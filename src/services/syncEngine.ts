import {
  ensureVerifiedCallerProfile,
  formatForeignKeyViolationMessage,
  type ProfileRecoveryClient,
} from '../lib/profileRecovery.ts'
import { getSupabaseErrorMessage, supabase } from '../lib/supabase.ts'
import {
  deleteSyncQueueItem,
  getBibleLocalKV,
  getSyncQueueForUser,
  putSyncQueueItem,
  type SyncConflictInfo,
  type SyncEntityType,
  type SyncOperationRecord,
} from './localCache.ts'

const TOMBSTONE_SONGS_KEY = 'deleted_songs_tombstones_v1'
const TOMBSTONE_VERSIONS_KEY = 'deleted_versions_tombstones_v1'

export async function readDeletedSongTombstones(): Promise<{
  songIds: Set<string>
  versionIds: Set<string>
}> {
  const [songArr, verArr] = await Promise.all([
    getBibleLocalKV<string[]>(TOMBSTONE_SONGS_KEY).catch(() => []),
    getBibleLocalKV<string[]>(TOMBSTONE_VERSIONS_KEY).catch(() => []),
  ])
  return {
    songIds: new Set((songArr ?? []).map((v) => String(v).trim().toLowerCase()).filter(Boolean)),
    versionIds: new Set((verArr ?? []).map((v) => String(v).trim().toLowerCase()).filter(Boolean)),
  }
}

export type SyncOverallState = 'synced' | 'offline' | 'pending' | 'syncing' | 'error' | 'conflict'

export interface SyncSnapshot {
  activeUserId: string | null
  isOnline: boolean
  overallState: SyncOverallState
  pendingCount: number
  syncingCount: number
  failedCount: number
  conflictCount: number
  sessionExpired: boolean
  lastSyncedAt: string | null
  lastError: string | null
  items: SyncOperationRecord[]
}

export type SyncExecutionOutcome =
  | { status: 'synced'; remoteUpdatedAt?: string | null }
  | {
      status: 'conflict'
      reason: SyncConflictInfo['reason']
      remoteUpdatedAt: string | null
      remoteSnapshot: Record<string, unknown> | null
    }
  | {
      status: 'error'
      message: string
      retryable: boolean
      sessionExpired?: boolean
    }

export interface SyncStorageAdapter {
  getAllForUser: (userId: string) => Promise<SyncOperationRecord[]>
  put: (item: SyncOperationRecord) => Promise<void>
  remove: (operationId: string, userId: string) => Promise<void>
}

export interface SyncRemoteExecutor {
  execute: (op: SyncOperationRecord) => Promise<SyncExecutionOutcome>
}

export interface SyncSessionVerifier {
  verifyUserSession: (expectedUserId: string) => Promise<{
    valid: boolean
    reason?: 'expired' | 'mismatch' | 'offline' | 'profile_missing' | 'permission' | 'database'
    message?: string
  }>
}

export interface SyncCoordinatorOptions {
  storage: SyncStorageAdapter
  executor: SyncRemoteExecutor
  sessionVerifier: SyncSessionVerifier
  isOnline?: () => boolean
  maxRetries?: number
  retryDelaysMs?: number[]
  now?: () => number
  onItemSynced?: (op: SyncOperationRecord, remoteUpdatedAt: string | null) => Promise<void> | void
}

const DEFAULT_RETRY_DELAYS_MS = [2000, 5000, 15000, 30000, 60000]
const MAX_DEFAULT_RETRIES = 5

const SENSITIVE_PAYLOAD_KEYS = new Set([
  'access_token',
  'refresh_token',
  'service_role_key',
  'jwt',
  'password',
  'password_hash',
  'authorization',
])

function stripSensitiveKeys(input: Record<string, unknown>): Record<string, unknown> {
  const clean: Record<string, unknown> = {}
  for (const [key, val] of Object.entries(input || {})) {
    if (!SENSITIVE_PAYLOAD_KEYS.has(key.toLowerCase())) {
      clean[key] = val
    }
  }
  return clean
}

function isRemoteTimestampNewer(remoteTs: string | null | undefined, baseTs: string | null | undefined): boolean {
  if (!remoteTs || !baseTs) return false
  if (remoteTs === baseTs) return false
  const remoteMs = Date.parse(remoteTs)
  const baseMs = Date.parse(baseTs)
  if (Number.isNaN(remoteMs) || Number.isNaN(baseMs)) {
    return remoteTs !== baseTs
  }
  return remoteMs > baseMs + 500
}

export function classifySupabaseSyncError(err: unknown): {
  message: string
  retryable: boolean
  sessionExpired: boolean
} {
  const code = typeof err === 'object' && err && 'code' in err ? String((err as { code?: unknown }).code ?? '') : ''
  const status = typeof err === 'object' && err && 'status' in err ? Number((err as { status?: unknown }).status ?? 0) : 0
  const message = getSupabaseErrorMessage(err, 'Synchronization failed.')
  const lower = message.toLowerCase()

  if (status === 401 || code === 'PGRST301' || lower.includes('jwt') || lower.includes('token expired') || lower.includes('invalid token')) {
    return { message: 'Session expired. Please sign in again to resume sync.', retryable: false, sessionExpired: true }
  }

  if (
    status === 403 ||
    code === '42501' ||
    lower.includes('row-level security') ||
    lower.includes('permission denied') ||
    lower.includes('suspended') ||
    lower.includes('insufficient privilege')
  ) {
    return { message, retryable: false, sessionExpired: false }
  }

  if (code === '23503') {
    console.warn('[LyricalChurch Sync] PostgreSQL 23503 foreign key violation:', { code, status })
    return {
      message: formatForeignKeyViolationMessage(err),
      retryable: false,
      sessionExpired: false,
    }
  }

  if (code === '22P02' || code === '23502' || code === '23505' || code === '23514' || status === 400 || status === 422) {
    return { message, retryable: false, sessionExpired: false }
  }

  return { message, retryable: true, sessionExpired: false }
}

export interface SyncClientQueryResult<T = Record<string, unknown>> {
  data?: T | null
  error?: unknown
  count?: number | null
}

export type SyncDeleteChain = Promise<SyncClientQueryResult> & {
  eq: (col: string, val: unknown) => SyncDeleteChain
}

export interface SyncSupabaseClient {
  from: (table: string) => {
    select: (columns: string) => {
      eq: (col: string, val: unknown) => {
        eq: (col: string, val: unknown) => {
          maybeSingle: () => Promise<SyncClientQueryResult>
        }
        maybeSingle: () => Promise<SyncClientQueryResult>
      }
    }
    insert: (values: Record<string, unknown> | Array<Record<string, unknown>>) => Promise<SyncClientQueryResult>
    update: (
      values: Record<string, unknown>,
      options?: { count?: 'exact' | 'planned' | 'estimated' }
    ) => {
      eq: (col: string, val: unknown) => Promise<SyncClientQueryResult>
    }
    upsert: (
      values: Record<string, unknown>,
      options?: { onConflict?: string }
    ) => Promise<SyncClientQueryResult> & {
      select: (columns: string) => {
        single: () => Promise<SyncClientQueryResult>
      }
    }
    delete: () => {
      eq: (col: string, val: unknown) => SyncDeleteChain
    }
  }
}

function isDuplicateKeyError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false
  const code = 'code' in err ? String((err as { code?: unknown }).code ?? '') : ''
  const msg = 'message' in err ? String((err as { message?: unknown }).message ?? '').toLowerCase() : ''
  return code === '23505' || msg.includes('duplicate key')
}

export function buildPresentationUpdateFields(
  p: Record<string, unknown>,
  authenticatedUserId: string,
  existingRow: Record<string, unknown> | null,
  tombstones?: { songIds: Set<string>; versionIds: Set<string> }
): Record<string, unknown> {
  const fields: Record<string, unknown> = {
    title: (p.title as string) || 'Untitled Presentation',
    aspect_ratio: (p.aspectRatio as string) || '16:9',
    canvas_width: Number(p.width) || 1920,
    canvas_height: Number(p.height) || 1080,
    dimension_unit: (p.unit as string) || 'px',
    content_category: (p.contentCategory as string) || 'worship_lyrics',
    header_footer_config: (p.headerFooter as Record<string, unknown>) || {},
    theme_config: { slidesSnapshot: p.slides ?? [] },
    updated_by: authenticatedUserId,
  }

  // Never write is_public or publication lifecycle columns from ordinary offline/content sync
  if ('workspaceId' in p && p.workspaceId !== undefined) {
    fields.workspace_id = (p.workspaceId as string | null) ?? null
  } else if (!existingRow) {
    fields.workspace_id = null
  }

  const rawSongId =
    'songId' in p && p.songId !== undefined
      ? ((p.songId as string | null) ?? null)
      : 'song_id' in p && p.song_id !== undefined
        ? ((p.song_id as string | null) ?? null)
        : undefined
  const songTombstoned = Boolean(
    typeof rawSongId === 'string' && tombstones?.songIds.has(rawSongId.trim().toLowerCase())
  )

  if (songTombstoned) {
    fields.song_id = null
    fields.song_version_id = null
  } else if (rawSongId !== undefined) {
    fields.song_id = rawSongId
  } else if (!existingRow) {
    fields.song_id = null
  }

  const rawVersionId =
    typeof p.songVersionId === 'string'
      ? p.songVersionId
      : typeof p.song_version_id === 'string'
        ? p.song_version_id
        : null
  const versionTombstoned = Boolean(
    rawVersionId && tombstones?.versionIds.has(rawVersionId.trim().toLowerCase())
  )

  if (!songTombstoned && !versionTombstoned && rawSongId !== null) {
    if (
      import.meta.env?.VITE_ENABLE_SONG_VERSIONS === 'true' &&
      p.songVersionSourceKind === 'db_version' &&
      rawVersionId &&
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(rawVersionId)
    ) {
      fields.song_version_id = rawVersionId
    }
  } else if (existingRow && (songTombstoned || versionTombstoned || rawSongId === null)) {
    fields.song_version_id = null
  }

  return fields
}

const PRESENTATION_SELECT_COLS =
  'id, title, updated_at, is_public, publication_status, review_note, submitted_at, reviewed_at, published_at, theme_config, header_footer_config, content_category, aspect_ratio, canvas_width, canvas_height, dimension_unit, workspace_id, song_id, created_by'

async function checkUpdatedAtConflict(
  client: SyncSupabaseClient,
  table:
    | 'presentations'
    | 'bible_notes'
    | 'bible_journal_entries'
    | 'service_plans'
    | 'songs'
    | 'song_versions'
    | 'templates'
    | 'testimonies',
  idCol: 'id',
  ownerCol: 'created_by' | 'user_id' | 'creator_id' | 'author_id' | null,
  selectCols: string,
  op: SyncOperationRecord
): Promise<{ conflict: SyncExecutionOutcome | null; existingRow: Record<string, unknown> | null }> {
  const baseQuery = client.from(table).select(selectCols).eq(idCol, op.recordId)
  const { data: existing, error: fetchErr } = ownerCol
    ? await baseQuery.eq(ownerCol, op.userId).maybeSingle()
    : await baseQuery.maybeSingle()

  if (fetchErr) {
    const classified = classifySupabaseSyncError(fetchErr)
    return { conflict: { status: 'error', ...classified }, existingRow: null }
  }

  const row = (existing as Record<string, unknown> | null) ?? null
  if (!row && op.baseUpdatedAt) {
    return {
      conflict: {
        status: 'conflict',
        reason: 'remote_deleted',
        remoteUpdatedAt: null,
        remoteSnapshot: null,
      },
      existingRow: null,
    }
  }

  const remoteUpdatedAt = typeof row?.updated_at === 'string' ? row.updated_at : null
  if (row && isRemoteTimestampNewer(remoteUpdatedAt, op.baseUpdatedAt)) {
    return {
      conflict: {
        status: 'conflict',
        reason: 'remote_newer',
        remoteUpdatedAt,
        remoteSnapshot: row,
      },
      existingRow: row,
    }
  }

  return { conflict: null, existingRow: row }
}

async function fetchPresentationUpdatedAtAfterWrite(
  client: SyncSupabaseClient,
  recordId: string
): Promise<SyncExecutionOutcome> {
  const { data: fetched, error: fetchErr } = await client
    .from('presentations')
    .select('updated_at')
    .eq('id', recordId)
    .maybeSingle()

  if (fetchErr || !fetched || typeof fetched.updated_at !== 'string') {
    const detail = fetchErr ? classifySupabaseSyncError(fetchErr) : null
    const reason = detail?.message || 'The record could not be read back under current permissions.'
    return {
      status: 'error',
      message: `Presentation write succeeded, but timestamp retrieval failed: ${reason}`,
      retryable: false,
      sessionExpired: detail?.sessionExpired ?? false,
    }
  }

  return { status: 'synced', remoteUpdatedAt: fetched.updated_at }
}

async function updateExistingPresentationWithoutCreatorOverwrite(
  client: SyncSupabaseClient,
  op: SyncOperationRecord,
  existingRow: Record<string, unknown>
): Promise<SyncExecutionOutcome> {
  const remoteStatus = typeof existingRow.publication_status === 'string' ? existingRow.publication_status : null
  if (remoteStatus === 'under_review' || remoteStatus === 'published') {
    return {
      status: 'error',
      message:
        remoteStatus === 'under_review'
          ? 'Presentation is locked while awaiting publication review. Cancel submission to edit and sync.'
          : 'Published presentation is locked. Withdraw to draft before syncing content changes.',
      retryable: false,
      sessionExpired: false,
    }
  }

  // Never pass created_by on UPDATE so workspace/invited collaborators preserve original creator attribution
  const tombstones = await readDeletedSongTombstones()
  const updatePayload = buildPresentationUpdateFields(op.payload, op.userId, existingRow, tombstones)
  const { error: updErr, count } = await client
    .from('presentations')
    .update(updatePayload, { count: 'exact' })
    .eq('id', op.recordId)

  if (updErr) {
    return { status: 'error', ...classifySupabaseSyncError(updErr) }
  }
  // PostgreSQL RLS UPDATE USING filters unauthorized rows to 0 affected rows without raising an error
  if (count === 0) {
    return {
      status: 'error',
      message: 'Permission denied: you do not have edit access to update this presentation.',
      retryable: false,
      sessionExpired: false,
    }
  }

  return fetchPresentationUpdatedAtAfterWrite(client, op.recordId)
}

export type SyncSupabaseClientWithOptionalAuth = SyncSupabaseClient & {
  auth?: ProfileRecoveryClient['auth']
}

export async function executeSupabaseSyncOperation(
  op: SyncOperationRecord,
  injectedClient?: SyncSupabaseClientWithOptionalAuth | null
): Promise<SyncExecutionOutcome> {
  const client = injectedClient ?? (supabase as unknown as SyncSupabaseClientWithOptionalAuth | null)
  if (!client) {
    return { status: 'error', message: 'Supabase not configured.', retryable: true }
  }

  if (!op.userId?.trim()) {
    return {
      status: 'error',
      message: 'Missing operation owner identity. Refusing unauthenticated cloud write.',
      retryable: false,
      sessionExpired: false,
    }
  }

  // When a live auth-capable client is supplied, verify caller identity matches op.userId
  // and ensure public.profiles exists before submitting profile-referenced writes.
  if (client.auth && typeof client.auth.getUser === 'function') {
    const profileCheck = await ensureVerifiedCallerProfile(
      client as unknown as ProfileRecoveryClient,
      op.userId
    )
    if (!profileCheck.ok) {
      if (profileCheck.reason === 'network' || profileCheck.reason === 'offline') {
        return { status: 'error', message: profileCheck.message, retryable: true, sessionExpired: false }
      }
      if (profileCheck.reason === 'session_invalid') {
        return { status: 'error', message: profileCheck.message, retryable: false, sessionExpired: true }
      }
      return { status: 'error', message: profileCheck.message, retryable: false, sessionExpired: false }
    }
  }

  const p = op.payload
  try {
    if (op.entityType === 'presentation') {
      if (op.operationType === 'delete') {
        const { error } = await client
          .from('presentations')
          .delete()
          .eq('id', op.recordId)
          .eq('created_by', op.userId)
        if (error) return { status: 'error', ...classifySupabaseSyncError(error) }
        return { status: 'synced', remoteUpdatedAt: null }
      }

      // Query by presentation ID only (no created_by filter) so authorized collaborators detect remote state via RLS
      const { conflict, existingRow } = await checkUpdatedAtConflict(
        client,
        'presentations',
        'id',
        null,
        PRESENTATION_SELECT_COLS,
        op
      )
      if (conflict) return conflict

      if (existingRow) {
        return updateExistingPresentationWithoutCreatorOverwrite(client, op, existingRow)
      }

      // Insert new presentation without RETURNING/.select() so INSERT does not trigger STABLE SELECT RLS prematurely
      const tombstones = await readDeletedSongTombstones()
      const insertPayload: Record<string, unknown> = {
        id: op.recordId,
        ...buildPresentationUpdateFields(p, op.userId, null, tombstones),
        created_by: op.userId,
      }
      const { error: insErr } = await client.from('presentations').insert(insertPayload)

      if (!insErr) {
        return fetchPresentationUpdatedAtAfterWrite(client, op.recordId)
      }

      // Handle concurrent duplicate-key (23505) race safely
      if (isDuplicateKeyError(insErr)) {
        const { data: recheckData, error: recheckErr } = await client
          .from('presentations')
          .select(PRESENTATION_SELECT_COLS)
          .eq('id', op.recordId)
          .maybeSingle()

        if (recheckErr) {
          return { status: 'error', ...classifySupabaseSyncError(recheckErr) }
        }

        const recheckRow = (recheckData as Record<string, unknown> | null) ?? null
        if (!recheckRow) {
          return {
            status: 'error',
            message: 'Permission denied: a presentation with this ID already exists and is not accessible.',
            retryable: false,
            sessionExpired: false,
          }
        }

        const remoteUpdatedAt = typeof recheckRow.updated_at === 'string' ? recheckRow.updated_at : null
        const remoteCreator = typeof recheckRow.created_by === 'string' ? recheckRow.created_by : null
        const baselineTs = op.baseUpdatedAt ?? op.localUpdatedAt
        const concurrentByOtherCreator = Boolean(remoteCreator && remoteCreator !== op.userId && !op.baseUpdatedAt)

        if (concurrentByOtherCreator || isRemoteTimestampNewer(remoteUpdatedAt, baselineTs)) {
          return {
            status: 'conflict',
            reason: 'remote_newer',
            remoteUpdatedAt,
            remoteSnapshot: recheckRow,
          }
        }

        return updateExistingPresentationWithoutCreatorOverwrite(client, op, recheckRow)
      }

      return { status: 'error', ...classifySupabaseSyncError(insErr) }
    }

    if (op.entityType === 'bible_note') {
      if (op.operationType === 'delete') {
        const { error } = await client.from('bible_notes').delete().eq('id', op.recordId).eq('user_id', op.userId)
        if (error) return { status: 'error', ...classifySupabaseSyncError(error) }
        return { status: 'synced', remoteUpdatedAt: null }
      }

      const { conflict } = await checkUpdatedAtConflict(
        client,
        'bible_notes',
        'id',
        'user_id',
        'id, translation_code, book_id, chapter, verse_start, note_text, is_private, created_at, updated_at',
        op
      )
      if (conflict) return conflict

      const { data, error } = await client
        .from('bible_notes')
        .upsert({
          id: op.recordId,
          user_id: op.userId,
          translation_code: (p.translationCode as string) || 'KJV',
          book_id: Number(p.bookId),
          chapter: Number(p.chapter),
          verse_start: Number(p.verseStart),
          note_text: (p.noteText as string) || '',
          is_private: p.isPrivate !== false,
        })
        .select('updated_at')
        .single()

      if (error) return { status: 'error', ...classifySupabaseSyncError(error) }
      return { status: 'synced', remoteUpdatedAt: (data?.updated_at as string) ?? new Date().toISOString() }
    }

    if (op.entityType === 'bible_highlight') {
      const translationCode = (p.translationCode as string) || 'KJV'
      const bookId = Number(p.bookId)
      const chapter = Number(p.chapter)
      const verse = Number(p.verse)
      if (op.operationType === 'delete') {
        const { error } = await client
          .from('bible_highlights')
          .delete()
          .eq('user_id', op.userId)
          .eq('translation_code', translationCode)
          .eq('book_id', bookId)
          .eq('chapter', chapter)
          .eq('verse', verse)
        if (error) return { status: 'error', ...classifySupabaseSyncError(error) }
        return { status: 'synced', remoteUpdatedAt: null }
      }
      const { error } = await client.from('bible_highlights').upsert(
        {
          user_id: op.userId,
          translation_code: translationCode,
          book_id: bookId,
          chapter,
          verse,
          color: (p.color as string) || '#8B5CF6',
        },
        { onConflict: 'user_id,translation_code,book_id,chapter,verse' }
      )
      if (error) return { status: 'error', ...classifySupabaseSyncError(error) }
      return { status: 'synced', remoteUpdatedAt: null }
    }

    if (op.entityType === 'bible_bookmark') {
      const translationCode = (p.translationCode as string) || 'KJV'
      const bookId = Number(p.bookId)
      const chapter = Number(p.chapter)
      const verse = Number(p.verse)
      if (op.operationType === 'delete') {
        const { error } = await client
          .from('bible_bookmarks')
          .delete()
          .eq('user_id', op.userId)
          .eq('translation_code', translationCode)
          .eq('book_id', bookId)
          .eq('chapter', chapter)
          .eq('verse', verse)
        if (error) return { status: 'error', ...classifySupabaseSyncError(error) }
        return { status: 'synced', remoteUpdatedAt: null }
      }
      const { error } = await client.from('bible_bookmarks').upsert(
        {
          user_id: op.userId,
          translation_code: translationCode,
          book_id: bookId,
          chapter,
          verse,
          label: (p.label as string) || '',
        },
        { onConflict: 'user_id,translation_code,book_id,chapter,verse' }
      )
      if (error) return { status: 'error', ...classifySupabaseSyncError(error) }
      return { status: 'synced', remoteUpdatedAt: null }
    }

    if (op.entityType === 'journal_entry') {
      if (op.operationType === 'delete') {
        const { error } = await client
          .from('bible_journal_entries')
          .delete()
          .eq('id', op.recordId)
          .eq('user_id', op.userId)
        if (error) return { status: 'error', ...classifySupabaseSyncError(error) }
        return { status: 'synced', remoteUpdatedAt: null }
      }

      const { conflict } = await checkUpdatedAtConflict(
        client,
        'bible_journal_entries',
        'id',
        'user_id',
        'id, title, body, entry_type, tags, is_private, created_at, updated_at',
        op
      )
      if (conflict) return conflict

      const corePayload = {
        id: op.recordId,
        user_id: op.userId,
        title: (p.title as string) || '',
        body: (p.body as string) || '',
        entry_type: (p.entryType as string) || 'reflection',
        tags: Array.isArray(p.tags) ? (p.tags as string[]) : [],
        is_private: p.isPrivate !== false,
      }
      const extendedPayload = {
        ...corePayload,
        content_html: typeof p.contentHtml === 'string' ? p.contentHtml : '',
        notebook_name: typeof p.notebookName === 'string' && p.notebookName.trim() ? p.notebookName.trim() : 'Personal Devotions',
        folder_name: typeof p.folderName === 'string' && p.folderName.trim() ? p.folderName.trim() : 'General',
        drawing_data_url: typeof p.drawingDataUrl === 'string' ? p.drawingDataUrl : '',
        attachments: Array.isArray(p.attachments) ? p.attachments : [],
        is_favourite: Boolean(p.isFavourite),
        linked_passages: Array.isArray(p.linkedPassages) ? p.linkedPassages : [],
      }

      let { data, error } = await client
        .from('bible_journal_entries')
        .upsert(extendedPayload)
        .select('updated_at')
        .single()

      if (
        error &&
        ((error as { code?: string }).code === '42703' ||
          (error as { code?: string }).code === 'PGRST204' ||
          /column .* does not exist/i.test((error as { message?: string }).message || ''))
      ) {
        const retry = await client
          .from('bible_journal_entries')
          .upsert(corePayload)
          .select('updated_at')
          .single()
        data = retry.data
        error = retry.error
      }

      if (error) return { status: 'error', ...classifySupabaseSyncError(error) }
      return { status: 'synced', remoteUpdatedAt: (data?.updated_at as string) ?? new Date().toISOString() }
    }

    if (op.entityType === 'service_plan') {
      if (op.operationType === 'delete') {
        const { error } = await client
          .from('service_plans')
          .delete()
          .eq('id', op.recordId)
          .eq('created_by', op.userId)
        if (error) return { status: 'error', ...classifySupabaseSyncError(error) }
        return { status: 'synced', remoteUpdatedAt: null }
      }

      const { conflict } = await checkUpdatedAtConflict(
        client,
        'service_plans',
        'id',
        'created_by',
        'id, title, service_date, occasion, updated_at',
        op
      )
      if (conflict) return conflict

      const { data, error: planErr } = await client
        .from('service_plans')
        .upsert({
          id: op.recordId,
          title: (p.title as string) || 'Worship Service Plan',
          service_date: (p.serviceDate as string | null) || null,
          occasion: (p.occasion as string) || 'Sunday Worship',
          created_by: op.userId,
        })
        .select('updated_at')
        .single()

      if (planErr) return { status: 'error', ...classifySupabaseSyncError(planErr) }

      const { error: delItemsErr } = await client
        .from('service_plan_items')
        .delete()
        .eq('service_plan_id', op.recordId)
      if (delItemsErr) return { status: 'error', ...classifySupabaseSyncError(delItemsErr) }

      const items = Array.isArray(p.items) ? (p.items as Array<Record<string, unknown>>) : []
      if (items.length > 0) {
        const tombstones = await readDeletedSongTombstones()
        const isUuidStr = (val: unknown): val is string =>
          typeof val === 'string' &&
          /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val)
        const activeSongIdOf = (rawId: unknown): string | null => {
          if (typeof rawId !== 'string' || !rawId.trim()) return null
          return tombstones.songIds.has(rawId.trim().toLowerCase()) ? null : rawId
        }
        const unresolvedSlugs = Array.from(
          new Set(
            items
              .map((it) => activeSongIdOf(it.songId))
              .filter((sid): sid is string => typeof sid === 'string' && sid.trim().length > 0 && !isUuidStr(sid))
          )
        )
        const slugToUuid = new Map<string, string>()
        if (unresolvedSlugs.length > 0) {
          const slugResults = await Promise.all(
            unresolvedSlugs.map((slug) =>
              client.from('songs').select('id, slug').eq('slug', slug).maybeSingle()
            )
          )
          for (const res of slugResults) {
            const row = res.data as Record<string, unknown> | null
            if (row && typeof row.slug === 'string' && typeof row.id === 'string') {
              slugToUuid.set(row.slug, row.id)
            }
          }
        }

        const { error: insItemsErr } = await client.from('service_plan_items').insert(
          items.map((it, idx) => {
            const cleanSongRef = activeSongIdOf(it.songId)
            const resolvedSongId = isUuidStr(cleanSongRef)
              ? cleanSongRef
              : typeof cleanSongRef === 'string'
                ? slugToUuid.get(cleanSongRef) ?? null
                : null
            const safeSongId =
              resolvedSongId && tombstones.songIds.has(resolvedSongId.toLowerCase()) ? null : resolvedSongId
            const rawVerId = typeof it.songVersionId === 'string' ? it.songVersionId : null
            const safeVerId =
              safeSongId &&
              rawVerId &&
              isUuidStr(rawVerId) &&
              !tombstones.versionIds.has(rawVerId.trim().toLowerCase()) &&
              import.meta.env?.VITE_ENABLE_SONG_VERSIONS === 'true' &&
              it.songVersionSourceKind === 'db_version'
                ? rawVerId
                : null
            return {
              id: it.id as string,
              service_plan_id: op.recordId,
              item_type: (it.itemType as string) || 'custom',
              title: (it.title as string) || 'Section',
              sort_order: idx + 1,
              duration_minutes: Number(it.durationMinutes) || 5,
              song_id: safeSongId,
              ...(safeVerId ? { song_version_id: safeVerId } : {}),
              bible_reference: (it.bibleReference as string) || '',
              assigned_to: (it.assignedTo as string) || '',
              notes: (it.notes as string) || '',
            }
          })
        )
        if (insItemsErr) return { status: 'error', ...classifySupabaseSyncError(insItemsErr) }
      }

      return { status: 'synced', remoteUpdatedAt: (data?.updated_at as string) ?? new Date().toISOString() }
    }

    if (op.entityType === 'song') {
      const tombstones = await readDeletedSongTombstones()
      if (tombstones.songIds.has(op.recordId.toLowerCase())) {
        return {
          status: 'error',
          message: 'This song was permanently deleted or archived. Remove local offline entry instead of re-uploading.',
          retryable: false,
        }
      }
      if (op.operationType === 'delete') {
        return {
          status: 'error',
          message: 'Songs must be archived or submitted for permanent deletion review through governed RPCs.',
          retryable: false,
        }
      }
      const { conflict, existingRow } = await checkUpdatedAtConflict(
        client,
        'songs',
        'id',
        null,
        'id, created_by, updated_at',
        op
      )
      if (conflict) return conflict

      const fields: Record<string, unknown> = {
        title: typeof p.title === 'string' ? p.title : 'Untitled Worship Song',
        artist_name: typeof p.artist_name === 'string' ? p.artist_name : 'Church Worship Team',
        worship_band: typeof p.worship_band === 'string' ? p.worship_band : '',
        original_key: typeof p.original_key === 'string' ? p.original_key : 'C',
        tempo_bpm: typeof p.tempo_bpm === 'number' ? p.tempo_bpm : null,
        time_signature: typeof p.time_signature === 'string' ? p.time_signature : '4/4',
        language: typeof p.language === 'string' ? p.language : 'English',
        category_name: typeof p.category_name === 'string' ? p.category_name : 'Contemporary Worship',
        bible_references: typeof p.bible_references === 'string' ? p.bible_references : '',
        description: typeof p.description === 'string' ? p.description : '',
        cover_url: typeof p.cover_url === 'string' ? p.cover_url : '',
        cover_attribution: typeof p.cover_attribution === 'string' ? p.cover_attribution : '',
        youtube_url: typeof p.youtube_url === 'string' ? p.youtube_url : '',
        youtube_videos: Array.isArray(p.youtube_videos) ? p.youtube_videos : [],
        credits: typeof p.credits === 'string' ? p.credits : '',
        copyright_info: typeof p.copyright_info === 'string' ? p.copyright_info : '',
        occasion_tags: Array.isArray(p.occasion_tags) ? p.occasion_tags : [],
        mood_tags: Array.isArray(p.mood_tags) ? p.mood_tags : [],
      }

      if (existingRow) {
        const { error: updErr, count } = await client
          .from('songs')
          .update(fields, { count: 'exact' })
          .eq('id', op.recordId)
        if (updErr) return { status: 'error', ...classifySupabaseSyncError(updErr) }
        if (count === 0) {
          return {
            status: 'error',
            message: 'Permission denied updating this song in Supabase.',
            retryable: false,
          }
        }
        return { status: 'synced', remoteUpdatedAt: new Date().toISOString() }
      }

      const { error: insErr } = await client.from('songs').insert({
        id: op.recordId,
        slug: typeof p.slug === 'string' && p.slug.trim() ? p.slug.trim() : `song-${op.recordId.slice(0, 8)}`,
        ...fields,
        is_public: false,
        moderation_status: 'unpublished',
        created_by: op.userId,
      })
      if (insErr) return { status: 'error', ...classifySupabaseSyncError(insErr) }
      return { status: 'synced', remoteUpdatedAt: new Date().toISOString() }
    }

    if (op.entityType === 'song_version') {
      const tombstones = await readDeletedSongTombstones()
      if (tombstones.versionIds.has(op.recordId.toLowerCase())) {
        return {
          status: 'error',
          message: 'This musical version was deleted. Skipping offline re-upload.',
          retryable: false,
        }
      }
      if (op.operationType === 'delete') {
        const { error } = await client
          .from('song_versions')
          .delete()
          .eq('id', op.recordId)
          .eq('created_by', op.userId)
        if (error) return { status: 'error', ...classifySupabaseSyncError(error) }
        return { status: 'synced', remoteUpdatedAt: null }
      }
      const { conflict, existingRow } = await checkUpdatedAtConflict(
        client,
        'song_versions',
        'id',
        null,
        'id, canonical_song_id, updated_at',
        op
      )
      if (conflict) return conflict
      const fields: Record<string, unknown> = {
        version_label: typeof p.version_label === 'string' ? p.version_label : '',
        musical_key: typeof p.musical_key === 'string' ? p.musical_key : 'C',
        tempo_bpm: typeof p.tempo_bpm === 'number' ? p.tempo_bpm : null,
        time_signature: typeof p.time_signature === 'string' ? p.time_signature : '4/4',
        language: typeof p.language === 'string' ? p.language : 'English',
        arrangement_name: typeof p.arrangement_name === 'string' ? p.arrangement_name : '',
        lyrics_text: typeof p.lyrics_text === 'string' ? p.lyrics_text : '',
        chord_pro_text: typeof p.chord_pro_text === 'string' ? p.chord_pro_text : '',
        arrangement_order: Array.isArray(p.arrangement_order) ? p.arrangement_order : [],
        notes: typeof p.notes === 'string' ? p.notes : '',
      }
      if (existingRow) {
        const { error: updErr, count } = await client
          .from('song_versions')
          .update(fields, { count: 'exact' })
          .eq('id', op.recordId)
        if (updErr) return { status: 'error', ...classifySupabaseSyncError(updErr) }
        if (count === 0) {
          return { status: 'error', message: 'Permission denied updating this musical version.', retryable: false }
        }
        return { status: 'synced', remoteUpdatedAt: new Date().toISOString() }
      }
      const canonicalSongId = typeof p.canonical_song_id === 'string' ? p.canonical_song_id : ''
      if (!canonicalSongId) {
        return { status: 'error', message: 'Missing canonical song reference for version sync.', retryable: false }
      }
      const { error: insErr } = await client.from('song_versions').insert({
        id: op.recordId,
        canonical_song_id: canonicalSongId,
        ...fields,
        is_default: Boolean(p.is_default),
        is_public: false,
        moderation_status: 'unpublished',
        created_by: op.userId,
      })
      if (insErr) return { status: 'error', ...classifySupabaseSyncError(insErr) }
      return { status: 'synced', remoteUpdatedAt: new Date().toISOString() }
    }

    if (op.entityType === 'template') {
      if (op.operationType === 'delete') {
        const { error } = await client
          .from('templates')
          .delete()
          .eq('id', op.recordId)
          .eq('creator_id', op.userId)
        if (error) return { status: 'error', ...classifySupabaseSyncError(error) }
        return { status: 'synced', remoteUpdatedAt: null }
      }
      const { conflict, existingRow } = await checkUpdatedAtConflict(
        client,
        'templates',
        'id',
        null,
        'id, creator_id, updated_at',
        op
      )
      if (conflict) return conflict
      const fields: Record<string, unknown> = {
        title: typeof p.title === 'string' ? p.title : 'Untitled Template',
        description: typeof p.description === 'string' ? p.description : '',
        category: typeof p.category === 'string' ? p.category : 'Sunday Worship',
        template_type: typeof p.template_type === 'string' ? p.template_type : 'presentation',
        payload: p.payload && typeof p.payload === 'object' ? p.payload : {},
        tags: Array.isArray(p.tags) ? p.tags : [],
        slide_count: typeof p.slide_count === 'number' ? p.slide_count : 1,
      }
      if (existingRow) {
        const { error: updErr, count } = await client
          .from('templates')
          .update(fields, { count: 'exact' })
          .eq('id', op.recordId)
        if (updErr) return { status: 'error', ...classifySupabaseSyncError(updErr) }
        if (count === 0) {
          return { status: 'error', message: 'Permission denied updating this template.', retryable: false }
        }
        return { status: 'synced', remoteUpdatedAt: new Date().toISOString() }
      }
      const { error: insErr } = await client.from('templates').insert({
        id: op.recordId,
        ...fields,
        is_public: false,
        creator_id: op.userId,
      })
      if (insErr) return { status: 'error', ...classifySupabaseSyncError(insErr) }
      return { status: 'synced', remoteUpdatedAt: new Date().toISOString() }
    }

    if (op.entityType === 'song_arrangement') {
      const order = Array.isArray(p.arrangement_order) ? (p.arrangement_order as string[]) : []
      if (typeof p.song_version_id === 'string' && p.song_version_id) {
        const { error, count } = await client
          .from('song_versions')
          .update({ arrangement_order: order }, { count: 'exact' })
          .eq('id', p.song_version_id)
        if (error) return { status: 'error', ...classifySupabaseSyncError(error) }
        if (count === 0) {
          return { status: 'error', message: 'Permission denied updating version arrangement.', retryable: false }
        }
        return { status: 'synced', remoteUpdatedAt: new Date().toISOString() }
      }
      const { error, count } = await client
        .from('songs')
        .update({ arrangement_order: order }, { count: 'exact' })
        .eq('id', op.recordId)
      if (error) return { status: 'error', ...classifySupabaseSyncError(error) }
      if (count === 0) {
        return { status: 'error', message: 'Permission denied updating song arrangement.', retryable: false }
      }
      return { status: 'synced', remoteUpdatedAt: new Date().toISOString() }
    }

    if (op.entityType === 'testimony') {
      if (op.operationType === 'delete') {
        const { error } = await client
          .from('testimonies')
          .delete()
          .eq('id', op.recordId)
          .eq('author_id', op.userId)
        if (error) return { status: 'error', ...classifySupabaseSyncError(error) }
        return { status: 'synced', remoteUpdatedAt: null }
      }
      const { conflict } = await checkUpdatedAtConflict(
        client,
        'testimonies',
        'id',
        'author_id',
        'id, updated_at',
        op
      )
      if (conflict) return conflict
      const { data, error } = await client
        .from('testimonies')
        .upsert({
          id: op.recordId,
          author_id: op.userId,
          source_journal_id: typeof p.source_journal_id === 'string' ? p.source_journal_id : null,
          title: typeof p.title === 'string' ? p.title : 'Worship Testimony',
          body: typeof p.body === 'string' ? p.body : '',
          scripture_ref: typeof p.scripture_ref === 'string' ? p.scripture_ref : '',
          tags: Array.isArray(p.tags) ? p.tags : [],
          video_provider:
            p.video_provider === 'google_drive' || p.video_provider === 'external_url'
              ? p.video_provider
              : 'none',
          drive_file_id: typeof p.drive_file_id === 'string' ? p.drive_file_id : '',
          drive_file_name: typeof p.drive_file_name === 'string' ? p.drive_file_name : '',
          drive_mime_type: typeof p.drive_mime_type === 'string' ? p.drive_mime_type : '',
          drive_thumbnail_url: typeof p.drive_thumbnail_url === 'string' ? p.drive_thumbnail_url : '',
          video_url: typeof p.video_url === 'string' ? p.video_url : '',
          explicit_consent: Boolean(p.explicit_consent),
          consent_at: typeof p.consent_at === 'string' ? p.consent_at : null,
          is_published: false,
          moderation_status: 'draft',
        })
        .select('updated_at')
        .single()
      if (error) return { status: 'error', ...classifySupabaseSyncError(error) }
      return { status: 'synced', remoteUpdatedAt: (data?.updated_at as string) ?? new Date().toISOString() }
    }

    return { status: 'error', message: `Unsupported entity type: ${String(op.entityType)}`, retryable: false }
  } catch (err) {
    return { status: 'error', ...classifySupabaseSyncError(err) }
  }
}

export function createSupabaseSyncExecutor(client?: SyncSupabaseClient | null): SyncRemoteExecutor {
  return {
    execute: (op) => executeSupabaseSyncOperation(op, client),
  }
}

export class SyncCoordinator {
  private readonly storage: SyncStorageAdapter
  private readonly executor: SyncRemoteExecutor
  private readonly sessionVerifier: SyncSessionVerifier
  private readonly isOnlineFn: () => boolean
  private readonly maxRetries: number
  private readonly retryDelaysMs: number[]
  private readonly now: () => number
  private readonly onItemSynced?: SyncCoordinatorOptions['onItemSynced']

  private activeUserId: string | null = null
  private generation = 0
  private activeBatch: Promise<void> | null = null
  private inFlightOpIds = new Set<string>()
  private retryTimer: ReturnType<typeof setTimeout> | null = null
  private listeners = new Set<(snap: SyncSnapshot) => void>()

  private snapshot: SyncSnapshot = {
    activeUserId: null,
    isOnline: true,
    overallState: 'synced',
    pendingCount: 0,
    syncingCount: 0,
    failedCount: 0,
    conflictCount: 0,
    sessionExpired: false,
    lastSyncedAt: null,
    lastError: null,
    items: [],
  }

  constructor(options: SyncCoordinatorOptions) {
    this.storage = options.storage
    this.executor = options.executor
    this.sessionVerifier = options.sessionVerifier
    this.isOnlineFn =
      options.isOnline ??
      (() => (typeof navigator !== 'undefined' ? navigator.onLine : true))
    this.maxRetries = options.maxRetries ?? MAX_DEFAULT_RETRIES
    this.retryDelaysMs = options.retryDelaysMs ?? DEFAULT_RETRY_DELAYS_MS
    this.now = options.now ?? (() => Date.now())
    this.onItemSynced = options.onItemSynced
    this.snapshot.isOnline = this.isOnlineFn()
  }

  subscribe(listener: (snap: SyncSnapshot) => void): () => void {
    this.listeners.add(listener)
    listener(this.snapshot)
    return () => {
      this.listeners.delete(listener)
    }
  }

  getSnapshot(): SyncSnapshot {
    return this.snapshot
  }

  private emitSnapshot() {
    for (const listener of this.listeners) {
      listener(this.snapshot)
    }
  }

  private clearRetryTimer() {
    if (this.retryTimer) {
      clearTimeout(this.retryTimer)
      this.retryTimer = null
    }
  }

  private async refreshSnapshot(overrideSessionExpired?: boolean): Promise<SyncSnapshot> {
    const uid = this.activeUserId
    const online = this.isOnlineFn()
    if (!uid) {
      this.snapshot = {
        activeUserId: null,
        isOnline: online,
        overallState: online ? 'synced' : 'offline',
        pendingCount: 0,
        syncingCount: 0,
        failedCount: 0,
        conflictCount: 0,
        sessionExpired: false,
        lastSyncedAt: this.snapshot.lastSyncedAt,
        lastError: null,
        items: [],
      }
      this.emitSnapshot()
      return this.snapshot
    }

    const items = (await this.storage.getAllForUser(uid))
      .filter((i) => i.userId === uid)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))

    const pendingCount = items.filter((i) => i.status === 'pending').length
    const syncingCount = items.filter((i) => i.status === 'syncing').length
    const failedCount = items.filter((i) => i.status === 'failed').length
    const conflictCount = items.filter((i) => i.status === 'conflict').length
    const sessionExpired = overrideSessionExpired ?? this.snapshot.sessionExpired
    const lastError =
      items.find((i) => i.status === 'failed' && i.errorMessage)?.errorMessage ??
      (sessionExpired ? 'Session expired. Sign in again to synchronize pending edits.' : null)

    let overallState: SyncOverallState = 'synced'
    if (conflictCount > 0) overallState = 'conflict'
    else if (failedCount > 0 || sessionExpired) overallState = 'error'
    else if (syncingCount > 0) overallState = 'syncing'
    else if (!online) overallState = 'offline'
    else if (pendingCount > 0) overallState = 'pending'
    else overallState = 'synced'

    this.snapshot = {
      activeUserId: uid,
      isOnline: online,
      overallState,
      pendingCount,
      syncingCount,
      failedCount,
      conflictCount,
      sessionExpired,
      lastSyncedAt: this.snapshot.lastSyncedAt,
      lastError,
      items,
    }
    this.emitSnapshot()
    this.scheduleNextRetry(items)
    return this.snapshot
  }

  private scheduleNextRetry(items: SyncOperationRecord[]) {
    this.clearRetryTimer()
    const uid = this.activeUserId
    if (!uid || !this.isOnlineFn() || this.snapshot.sessionExpired) return
    const nextDueMs = items
      .filter((i) => i.status === 'pending' && i.nextRetryAt)
      .map((i) => Date.parse(i.nextRetryAt!))
      .filter((ms) => !Number.isNaN(ms))
      .sort((a, b) => a - b)[0]

    if (nextDueMs == null) return
    const waitMs = Math.max(50, nextDueMs - this.now())
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null
      if (this.activeUserId === uid && this.isOnlineFn()) {
        void this.syncPending(uid)
      }
    }, waitMs)
  }

  async setActiveUser(userId: string | null): Promise<void> {
    if (this.activeUserId === userId) {
      await this.refreshSnapshot()
      return
    }
    this.generation += 1
    this.clearRetryTimer()
    this.inFlightOpIds.clear()
    this.activeBatch = null
    this.activeUserId = userId

    if (!userId) {
      await this.refreshSnapshot(false)
      return
    }

    // Recover any records left stuck in 'syncing' from an interrupted reload/close
    const existing = await this.storage.getAllForUser(userId)
    for (const item of existing) {
      if (item.userId === userId && item.status === 'syncing') {
        await this.storage.put({
          ...item,
          status: 'pending',
          nextRetryAt: null,
        })
      }
    }

    await this.refreshSnapshot(false)
    if (this.isOnlineFn()) {
      await this.syncPending(userId)
    }
  }

  async handleConnectivityChange(online: boolean): Promise<void> {
    await this.refreshSnapshot(online ? this.snapshot.sessionExpired : undefined)
    if (online && this.activeUserId) {
      await this.syncPending(this.activeUserId, true)
    }
  }

  async enqueueOperation(input: {
    userId: string | null | undefined
    entityType: SyncEntityType
    recordId: string
    operationType: 'upsert' | 'delete'
    payload: Record<string, unknown>
    baseUpdatedAt?: string | null
  }): Promise<{ op: SyncOperationRecord | null; syncedImmediately: boolean; conflict: boolean }> {
    const userId = input.userId?.trim()
    if (!userId || !input.recordId) {
      return { op: null, syncedImmediately: false, conflict: false }
    }

    const nowIso = new Date(this.now()).toISOString()
    const cleanPayload = stripSensitiveKeys(input.payload)
    const existing = await this.storage.getAllForUser(userId)

    // Coalesce pending/failed item for same (userId, entityType, recordId) so rapid edits don't duplicate
    const reusable = existing.find(
      (item) =>
        item.userId === userId &&
        item.entityType === input.entityType &&
        item.recordId === input.recordId &&
        (item.status === 'pending' || item.status === 'failed')
    )

    const op: SyncOperationRecord = reusable
      ? {
          ...reusable,
          operationType: input.operationType,
          payload: cleanPayload,
          baseUpdatedAt:
            input.operationType === 'upsert'
              ? reusable.baseUpdatedAt ?? input.baseUpdatedAt ?? null
              : input.baseUpdatedAt ?? reusable.baseUpdatedAt ?? null,
          localUpdatedAt: nowIso,
          nextRetryAt: null,
          retryCount: 0,
          status: 'pending',
          errorMessage: null,
          conflictInfo: undefined,
        }
      : {
          operationId: crypto.randomUUID(),
          userId,
          operationType: input.operationType,
          entityType: input.entityType,
          recordId: input.recordId,
          payload: cleanPayload,
          baseUpdatedAt: input.baseUpdatedAt ?? null,
          localUpdatedAt: nowIso,
          createdAt: nowIso,
          lastAttemptedAt: null,
          nextRetryAt: null,
          retryCount: 0,
          status: 'pending',
          errorMessage: null,
        }

    await this.storage.put(op)
    if (this.activeUserId === userId) {
      await this.refreshSnapshot(false)
    }

    if (this.activeUserId === userId && this.isOnlineFn()) {
      await this.syncPending(userId, true)
      const afterItems = await this.storage.getAllForUser(userId)
      const stillInQueue = afterItems.find(
        (i) => i.userId === userId && i.entityType === input.entityType && i.recordId === input.recordId
      )
      return {
        op: stillInQueue ?? null,
        syncedImmediately: !stillInQueue,
        conflict: stillInQueue?.status === 'conflict',
      }
    }

    return { op, syncedImmediately: false, conflict: false }
  }

  async syncPending(targetUserId?: string, force = false): Promise<void> {
    const uid = targetUserId ?? this.activeUserId
    if (!uid || uid !== this.activeUserId || !this.isOnlineFn()) {
      await this.refreshSnapshot()
      return
    }

    if (this.activeBatch) {
      await this.activeBatch
      // Run once more if new pending items arrived while the previous batch ran
      if (this.activeUserId !== uid || !this.isOnlineFn()) return
      const remaining = (await this.storage.getAllForUser(uid)).some(
        (i) => i.userId === uid && i.status === 'pending' && (force || !i.nextRetryAt || Date.parse(i.nextRetryAt) <= this.now())
      )
      if (!remaining) return
    }

    const genAtStart = this.generation
    const batchPromise = this.processQueueBatch(uid, genAtStart, force).finally(() => {
      if (this.activeBatch === batchPromise) {
        this.activeBatch = null
      }
    })
    this.activeBatch = batchPromise
    await batchPromise
  }

  private async processQueueBatch(uid: string, genAtStart: number, force: boolean): Promise<void> {
    const sessionCheck = await this.sessionVerifier.verifyUserSession(uid)
    if (genAtStart !== this.generation || this.activeUserId !== uid) return

    if (!sessionCheck.valid) {
      if (
        sessionCheck.reason === 'profile_missing' ||
        sessionCheck.reason === 'permission' ||
        sessionCheck.reason === 'database'
      ) {
        const items = (await this.storage.getAllForUser(uid)).filter(
          (i) => i.userId === uid && i.status === 'pending'
        )
        const failureMsg =
          sessionCheck.message ||
          'Unable to verify your user profile on the server. Please refresh or sign in again.'
        for (const item of items) {
          await this.storage.put({
            ...item,
            status: 'failed',
            nextRetryAt: null,
            errorMessage: failureMsg,
          })
        }
      }
      await this.refreshSnapshot(sessionCheck.reason === 'expired')
      return
    }

    const queue = (await this.storage.getAllForUser(uid))
      .filter((i) => i.userId === uid)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))

    for (const candidate of queue) {
      if (genAtStart !== this.generation || this.activeUserId !== uid || !this.isOnlineFn()) break
      if (candidate.status !== 'pending') continue
      if (this.inFlightOpIds.has(candidate.operationId)) continue
      if (!force && candidate.nextRetryAt && Date.parse(candidate.nextRetryAt) > this.now()) continue

      // Re-verify caller identity right before processing if previous operation took time
      const stillValid = await this.sessionVerifier.verifyUserSession(uid)
      if (genAtStart !== this.generation || this.activeUserId !== uid) break
      if (!stillValid.valid) {
        if (
          stillValid.reason === 'profile_missing' ||
          stillValid.reason === 'permission' ||
          stillValid.reason === 'database'
        ) {
          await this.storage.put({
            ...candidate,
            status: 'failed',
            nextRetryAt: null,
            errorMessage:
              stillValid.message ||
              'Unable to verify your user profile on the server. Please sign in again.',
          })
        }
        await this.refreshSnapshot(stillValid.reason === 'expired')
        break
      }

      this.inFlightOpIds.add(candidate.operationId)
      try {
        const attemptAt = new Date(this.now()).toISOString()
        const syncingRecord: SyncOperationRecord = {
          ...candidate,
          status: 'syncing',
          lastAttemptedAt: attemptAt,
        }
        await this.storage.put(syncingRecord)
        await this.refreshSnapshot(false)

        const result = await this.executor.execute(syncingRecord)

        // If user signed out or switched accounts mid-request, never update in-memory UI for the wrong session;
        // still finalize only the server-confirmed record in that original uid's queue so it won't re-sync later.
        if (genAtStart !== this.generation || this.activeUserId !== uid) {
          if (result.status === 'synced') {
            await this.storage.remove(candidate.operationId, uid)
          } else {
            await this.storage.put({ ...syncingRecord, status: 'pending' })
          }
          break
        }

        // Verify a newer edit wasn't written while this op was in flight
        const latestList = await this.storage.getAllForUser(uid)
        const latestSelf = latestList.find((i) => i.operationId === candidate.operationId)
        const hasNewerForSameRecord = latestList.some(
          (i) =>
            i.userId === uid &&
            i.entityType === candidate.entityType &&
            i.recordId === candidate.recordId &&
            i.operationId !== candidate.operationId &&
            i.createdAt >= candidate.createdAt
        )

        if (result.status === 'synced') {
          if (this.onItemSynced && !hasNewerForSameRecord) {
            await this.onItemSynced(candidate, result.remoteUpdatedAt ?? null)
          }
          if (latestSelf) {
            await this.storage.remove(candidate.operationId, uid)
          }
          this.snapshot.lastSyncedAt = new Date(this.now()).toISOString()
        } else if (result.status === 'conflict') {
          await this.storage.put({
            ...syncingRecord,
            status: 'conflict',
            errorMessage:
              result.reason === 'remote_deleted'
                ? 'This item was deleted remotely on another device.'
                : 'A newer version exists on the server.',
            conflictInfo: {
              reason: result.reason,
              remoteUpdatedAt: result.remoteUpdatedAt,
              remoteSnapshot: result.remoteSnapshot,
            },
          })
        } else if (result.sessionExpired) {
          await this.storage.put({
            ...syncingRecord,
            status: 'pending',
            nextRetryAt: null,
            errorMessage: result.message,
          })
          await this.refreshSnapshot(true)
          break
        } else if (!result.retryable) {
          await this.storage.put({
            ...syncingRecord,
            status: 'failed',
            nextRetryAt: null,
            errorMessage: result.message,
          })
        } else {
          const nextCount = candidate.retryCount + 1
          if (nextCount >= this.maxRetries) {
            await this.storage.put({
              ...syncingRecord,
              retryCount: nextCount,
              status: 'failed',
              nextRetryAt: null,
              errorMessage: result.message,
            })
          } else {
            const delay = this.retryDelaysMs[Math.min(nextCount - 1, this.retryDelaysMs.length - 1)] ?? 60000
            await this.storage.put({
              ...syncingRecord,
              retryCount: nextCount,
              status: 'pending',
              nextRetryAt: new Date(this.now() + delay).toISOString(),
              errorMessage: result.message,
            })
          }
        }
      } finally {
        this.inFlightOpIds.delete(candidate.operationId)
      }
    }

    if (genAtStart === this.generation && this.activeUserId === uid) {
      await this.refreshSnapshot()
    }
  }

  async retryOperation(operationId: string, userId: string): Promise<void> {
    if (!userId || userId !== this.activeUserId) return
    const items = await this.storage.getAllForUser(userId)
    const target = items.find((i) => i.operationId === operationId && i.userId === userId)
    if (!target) return
    await this.storage.put({
      ...target,
      status: 'pending',
      retryCount: 0,
      nextRetryAt: null,
      errorMessage: null,
    })
    await this.refreshSnapshot(false)
    if (this.isOnlineFn()) {
      await this.syncPending(userId, true)
    }
  }

  async discardOperation(operationId: string, userId: string): Promise<void> {
    if (!userId || userId !== this.activeUserId) return
    await this.storage.remove(operationId, userId)
    await this.refreshSnapshot()
  }

  async resolveConflict(
    operationId: string,
    userId: string,
    choice: 'keep_local' | 'use_remote'
  ): Promise<{ resolved: boolean; remoteSnapshot: Record<string, unknown> | null; op?: SyncOperationRecord }> {
    if (!userId || userId !== this.activeUserId) {
      return { resolved: false, remoteSnapshot: null }
    }
    const items = await this.storage.getAllForUser(userId)
    const target = items.find((i) => i.operationId === operationId && i.userId === userId && i.status === 'conflict')
    if (!target) return { resolved: false, remoteSnapshot: null }

    const remoteSnapshot = target.conflictInfo?.remoteSnapshot ?? null
    if (choice === 'use_remote') {
      await this.storage.remove(operationId, userId)
      await this.refreshSnapshot()
      return { resolved: true, remoteSnapshot, op: target }
    }

    // Keep local: rebase baseUpdatedAt to remote's current timestamp so next upsert cleanly overwrites remote
    await this.storage.put({
      ...target,
      baseUpdatedAt: target.conflictInfo?.remoteUpdatedAt ?? null,
      status: 'pending',
      retryCount: 0,
      nextRetryAt: null,
      errorMessage: null,
      conflictInfo: undefined,
    })
    await this.refreshSnapshot(false)
    if (this.isOnlineFn()) {
      await this.syncPending(userId, true)
    }
    return { resolved: true, remoteSnapshot, op: target }
  }

  /**
   * Strips references to a deleted song or its versions from queued sync operations
   * so background sync never fails with 23503 or reintroduces stale song links.
   * Handles both camelCase UI payload keys (songId / songVersionId) and snake_case DB keys.
   */
  async purgeDeletedSongReferences(songId: string, explicitVersionIds: string[] = []): Promise<void> {
    const uid = this.activeUserId
    const normSong = songId.trim().toLowerCase()
    if (!uid || !normSong) return
    const items = await this.storage.getAllForUser(uid)
    const verSet = new Set(explicitVersionIds.map((v) => v.trim().toLowerCase()).filter(Boolean))
    let changed = false

    const matchesSong = (v: unknown) => typeof v === 'string' && v.trim().toLowerCase() === normSong
    const matchesVer = (v: unknown) => typeof v === 'string' && verSet.has(v.trim().toLowerCase())

    for (const op of items) {
      if (op.operationType !== 'upsert') continue
      const p = { ...op.payload }
      let dirty = false

      const songMatchedTop = matchesSong(p.songId) || matchesSong(p.song_id)
      const verMatchedTop = matchesVer(p.songVersionId) || matchesVer(p.song_version_id)
      if (songMatchedTop) {
        if ('songId' in p || p.songId !== undefined) p.songId = null
        if ('song_id' in p || p.song_id !== undefined) p.song_id = null
        dirty = true
      }
      if (songMatchedTop || verMatchedTop) {
        if ('songVersionId' in p || p.songVersionId !== undefined) p.songVersionId = null
        if ('song_version_id' in p || p.song_version_id !== undefined) p.song_version_id = null
        if ('songVersionSourceKind' in p) p.songVersionSourceKind = null
        dirty = true
      }

      if (Array.isArray(p.items)) {
        p.items = p.items.map((raw) => {
          if (!raw || typeof raw !== 'object') return raw
          const row = { ...(raw as Record<string, unknown>) }
          const songMatchedRow = matchesSong(row.songId) || matchesSong(row.song_id)
          const verMatchedRow = matchesVer(row.songVersionId) || matchesVer(row.song_version_id)
          if (songMatchedRow || verMatchedRow) {
            if (songMatchedRow) {
              if ('songId' in row || row.songId !== undefined) row.songId = null
              if ('song_id' in row || row.song_id !== undefined) row.song_id = null
            }
            if ('songVersionId' in row || row.songVersionId !== undefined) row.songVersionId = null
            if ('song_version_id' in row || row.song_version_id !== undefined) row.song_version_id = null
            if ('songVersionSourceKind' in row) row.songVersionSourceKind = null
            if ('songVersionLabel' in row) row.songVersionLabel = ''
            dirty = true
          }
          return row
        })
      }

      if (dirty) {
        await this.storage.put({ ...op, payload: p })
        changed = true
      }
    }

    if (changed) {
      await this.refreshSnapshot(false)
    }
  }
}

export const appSyncCoordinator = new SyncCoordinator({
  storage: {
    getAllForUser: getSyncQueueForUser,
    put: putSyncQueueItem,
    remove: deleteSyncQueueItem,
  },
  executor: {
    execute: (op) => executeSupabaseSyncOperation(op),
  },
  sessionVerifier: {
    verifyUserSession: async (expectedUserId: string) => {
      if (!supabase) return { valid: false, reason: 'offline' }
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        return { valid: false, reason: 'offline' }
      }
      try {
        const { data: sessionRes } = await supabase.auth.getSession()
        if (!sessionRes.session?.access_token) {
          return { valid: false, reason: 'expired' }
        }
        const profileCheck = await ensureVerifiedCallerProfile(
          supabase as unknown as ProfileRecoveryClient,
          expectedUserId
        )
        if (!profileCheck.ok) {
          if (profileCheck.reason === 'network' || profileCheck.reason === 'offline') {
            return { valid: false, reason: 'offline', message: profileCheck.message }
          }
          if (profileCheck.reason === 'session_invalid') {
            return { valid: false, reason: 'expired', message: profileCheck.message }
          }
          if (profileCheck.reason === 'mismatch') {
            return { valid: false, reason: 'mismatch', message: profileCheck.message }
          }
          if (profileCheck.reason === 'permission') {
            return { valid: false, reason: 'permission', message: profileCheck.message }
          }
          return { valid: false, reason: 'profile_missing', message: profileCheck.message }
        }
        return { valid: true }
      } catch {
        return { valid: false, reason: 'offline' }
      }
    },
  },
  onItemSynced: async (op, remoteUpdatedAt) => {
    // Update cached remoteUpdatedAt after offline/background sync so subsequent edits keep accurate conflict base
    if (op.operationType === 'upsert' && remoteUpdatedAt) {
      if (op.entityType === 'presentation') {
        const { loadStudioDraft, saveStudioDraft } = await import('./localCache.ts')
        const cached = await loadStudioDraft<Record<string, unknown>>(op.recordId, op.userId)
        if (cached) {
          await saveStudioDraft(op.recordId, { ...cached, remoteUpdatedAt }, op.userId)
        }
      } else if (op.entityType === 'journal_entry') {
        const { getBibleLocalKV, setBibleLocalKV } = await import('./localCache.ts')
        const cached = await getBibleLocalKV<Array<{ id?: string; remoteUpdatedAt?: string | null }>>(`journal:${op.userId}`)
        if (cached && cached.some((item) => item.id === op.recordId)) {
          await setBibleLocalKV(
            `journal:${op.userId}`,
            cached.map((item) => (item.id === op.recordId ? { ...item, remoteUpdatedAt } : item))
          )
        }
      } else if (op.entityType === 'service_plan') {
        const { getBibleLocalKV, setBibleLocalKV } = await import('./localCache.ts')
        const cached = await getBibleLocalKV<Array<{ id?: string; remoteUpdatedAt?: string | null }>>(`service_plans:${op.userId}`)
        if (cached && cached.some((item) => item.id === op.recordId)) {
          await setBibleLocalKV(
            `service_plans:${op.userId}`,
            cached.map((item) => (item.id === op.recordId ? { ...item, remoteUpdatedAt } : item))
          )
        }
      }
    }
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('lc-sync-updated', { detail: { entityType: op.entityType, recordId: op.recordId } }))
    }
  },
})
