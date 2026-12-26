import { getSupabaseErrorMessage } from './supabase.ts'

export interface VerifiedAuthUser {
  id: string
  email?: string | null
  user_metadata?: Record<string, unknown> | null
}

export interface ProfileRecoveryClient {
  auth: {
    getUser: () => Promise<{
      data: { user: VerifiedAuthUser | null }
      error: unknown
    }>
  }
  from: (table: string) => {
    select: (columns: string) => {
      eq: (col: string, val: string) => {
        maybeSingle: () => Promise<{
          data: Record<string, unknown> | null
          error: unknown
        }>
      }
    }
    insert: (values: Record<string, unknown>) => Promise<{ error: unknown }>
    update?: (values: Record<string, unknown>) => {
      eq: (col: string, val: string) => {
        select: () => {
          single: () => Promise<{
            data: Record<string, unknown> | null
            error: unknown
          }>
        }
      }
    }
  }
}

export const EDITABLE_PROFILE_KEYS = [
  'full_name',
  'display_name',
  'avatar_url',
  'church_name',
  'role_title',
  'bio',
  'is_public',
  'preferred_theme',
  'preferred_language',
  'username',
  'country_region',
  'ministry_interests',
  'notification_prefs',
  'share_bible_progress',
  'showcase_song_ids',
  'showcase_presentation_ids',
] as const

export interface SafeProfileUpdateResult {
  error: string | null
  warning?: string | null
  data: Record<string, unknown> | null
}

export type ProfileFailureReason =
  | 'offline'
  | 'network'
  | 'session_invalid'
  | 'mismatch'
  | 'permission'
  | 'database'

export type EnsureProfileResult =
  | {
      ok: true
      user: VerifiedAuthUser
      profile: Record<string, unknown>
      recovered: boolean
    }
  | {
      ok: false
      reason: ProfileFailureReason
      message: string
    }

const inFlightByClient = new WeakMap<object, Map<string, Promise<EnsureProfileResult>>>()

function getErrorMeta(err: unknown): { code: string; status: number; message: string; lower: string } {
  const code =
    typeof err === 'object' && err && 'code' in err
      ? String((err as { code?: unknown }).code ?? '')
      : ''
  const status =
    typeof err === 'object' && err && 'status' in err
      ? Number((err as { status?: unknown }).status ?? 0)
      : 0
  const message = getSupabaseErrorMessage(err, 'Database operation failed.')
  return { code, status, message, lower: message.toLowerCase() }
}

export function isNetworkLikeError(err: unknown): boolean {
  const { status, lower } = getErrorMeta(err)
  if (status === 0 && (lower.includes('fetch') || lower.includes('network') || lower.includes('offline') || lower.includes('load failed') || lower.includes('econnrefused') || lower.includes('timed out'))) {
    return true
  }
  return false
}

export function formatForeignKeyViolationMessage(err: unknown): string {
  const { lower, message } = getErrorMeta(err)
  if (lower.includes('creator_contacts_user_id_fkey')) {
    return 'Unable to save contact preferences because your user profile record was not found on the server. Please refresh or sign in again.'
  }
  if (lower.includes('presentations_created_by_fkey') || lower.includes('presentations_updated_by_fkey')) {
    return 'Unable to sync presentation because the creator profile record does not exist or the account session is no longer valid.'
  }
  if (lower.includes('profiles_id_fkey')) {
    return 'Your authentication account no longer exists on the server. Please sign out and sign in again.'
  }
  if (lower.includes('foreign key') || getErrorMeta(err).code === '23503') {
    return 'Cloud save blocked because a referenced profile or parent record could not be verified on the server.'
  }
  return message
}

function classifyProfileDbError(err: unknown): {
  reason: ProfileFailureReason
  message: string
} {
  const { code, status, lower } = getErrorMeta(err)
  if (isNetworkLikeError(err)) {
    return {
      reason: 'network',
      message: 'Network connection interrupted while verifying your profile. Your changes stay safe locally.',
    }
  }
  if (status === 401 || code === 'PGRST301' || lower.includes('jwt') || lower.includes('token expired') || lower.includes('session')) {
    return {
      reason: 'session_invalid',
      message: 'Your session has expired. Please sign in again to continue.',
    }
  }
  if (code === '23503' && lower.includes('profiles_id_fkey')) {
    return {
      reason: 'session_invalid',
      message: 'Your authentication account no longer exists on the server. Please sign out and sign in again.',
    }
  }
  if (
    status === 403 ||
    code === '42501' ||
    lower.includes('row-level security') ||
    lower.includes('permission denied') ||
    lower.includes('suspended') ||
    lower.includes('insufficient privilege')
  ) {
    return {
      reason: 'permission',
      message: 'Permission denied while accessing your profile record. If your account is restricted, contact an administrator.',
    }
  }
  return {
    reason: 'database',
    message: 'Could not verify your user profile due to a database error. Please try again.',
  }
}

/**
 * Verifies the live authenticated user directly against Supabase Auth (`getUser()`).
 * Never trusts cached UI state or local IDs, and never reassigns ownership on mismatch.
 */
export async function verifyLiveAuthUser(
  client: ProfileRecoveryClient | null | undefined,
  expectedUserId?: string | null
): Promise<
  | { ok: true; user: VerifiedAuthUser }
  | { ok: false; reason: ProfileFailureReason; message: string }
> {
  if (!client?.auth?.getUser) {
    return {
      ok: false,
      reason: 'offline',
      message: 'Authentication client is unavailable.',
    }
  }

  try {
    const { data, error } = await client.auth.getUser()
    if (error) {
      if (isNetworkLikeError(error)) {
        return {
          ok: false,
          reason: 'network',
          message: 'Network error while verifying authentication session.',
        }
      }
      const { code, status } = getErrorMeta(error)
      console.warn('[LyricalChurch Auth] Live getUser check failed:', { code, status })
      return {
        ok: false,
        reason: 'session_invalid',
        message: 'Your session is invalid or the account was removed. Please sign in again.',
      }
    }

    const liveUser = data?.user ?? null
    if (!liveUser?.id) {
      return {
        ok: false,
        reason: 'session_invalid',
        message: 'No active authenticated user session found. Please sign in again.',
      }
    }

    if (expectedUserId && liveUser.id !== expectedUserId) {
      console.warn('[LyricalChurch Auth] Authenticated user ID mismatch refused without reassignment.')
      return {
        ok: false,
        reason: 'mismatch',
        message: 'Account mismatch: this operation belongs to a different user account.',
      }
    }

    return { ok: true, user: liveUser }
  } catch (err) {
    if (isNetworkLikeError(err)) {
      return {
        ok: false,
        reason: 'network',
        message: 'Network error while verifying authentication session.',
      }
    }
    return {
      ok: false,
      reason: 'session_invalid',
      message: 'Unable to verify authentication session. Please sign in again.',
    }
  }
}

/**
 * Builds the minimal caller-owned insert payload permitted by Migration 010's
 * GRANT INSERT list and `"Users can insert own profile"` RLS policy.
 * Never sets moderation fields, roles, status overrides, or fabricated placeholders.
 */
export function buildSafeProfileInsertPayload(authUser: VerifiedAuthUser): Record<string, unknown> {
  const meta = authUser.user_metadata ?? {}
  const fullName = typeof meta.full_name === 'string' ? meta.full_name.trim() : ''
  const rawDisplay = typeof meta.display_name === 'string' ? meta.display_name.trim() : ''
  const avatarUrl = typeof meta.avatar_url === 'string' ? meta.avatar_url.trim() : ''

  return {
    id: authUser.id,
    email: (authUser.email ?? '').trim(),
    full_name: fullName,
    display_name: rawDisplay || fullName,
    avatar_url: avatarUrl,
  }
}

async function runEnsureVerifiedCallerProfile(
  client: ProfileRecoveryClient,
  expectedUserId?: string | null,
  options: { allowRecover?: boolean } = {}
): Promise<EnsureProfileResult> {
  const authCheck = await verifyLiveAuthUser(client, expectedUserId)
  if (!authCheck.ok) {
    return authCheck
  }
  const liveUser = authCheck.user

  // 1. Read existing profile first; treat query errors as failures, NEVER as missing row
  const { data: existingRow, error: selectErr } = await client
    .from('profiles')
    .select('*')
    .eq('id', liveUser.id)
    .maybeSingle()

  if (selectErr) {
    const classified = classifyProfileDbError(selectErr)
    const { code, status } = getErrorMeta(selectErr)
    console.warn('[LyricalChurch Profile] Existing profile lookup failed:', { code, status })
    return { ok: false, ...classified }
  }

  if (existingRow) {
    return { ok: true, user: liveUser, profile: existingRow, recovered: false }
  }

  if (options.allowRecover === false) {
    return {
      ok: false,
      reason: 'database',
      message: 'Your user profile record is missing on the server.',
    }
  }

  // 2. Genuinely missing profile for a live server-verified auth user: insert strictly caller-owned minimal row
  const payload = buildSafeProfileInsertPayload(liveUser)
  const { error: insertErr } = await client.from('profiles').insert(payload)

  if (insertErr) {
    const { code, status, lower } = getErrorMeta(insertErr)
    const isDuplicate = code === '23505' || lower.includes('duplicate key')
    if (!isDuplicate) {
      const classified = classifyProfileDbError(insertErr)
      console.warn('[LyricalChurch Profile] Profile recovery insert failed:', { code, status })
      return { ok: false, ...classified }
    }
  }

  // 3. Re-read existing or newly inserted profile row cleanly (handles 23505 concurrent creation safely)
  const { data: refetchedRow, error: refetchErr } = await client
    .from('profiles')
    .select('*')
    .eq('id', liveUser.id)
    .maybeSingle()

  if (refetchErr) {
    const classified = classifyProfileDbError(refetchErr)
    const { code, status } = getErrorMeta(refetchErr)
    console.warn('[LyricalChurch Profile] Post-recovery profile read failed:', { code, status })
    return { ok: false, ...classified }
  }

  if (!refetchedRow) {
    return {
      ok: false,
      reason: 'database',
      message: 'Profile recovery did not complete. Please refresh and sign in again.',
    }
  }

  return {
    ok: true,
    user: liveUser,
    profile: refetchedRow,
    recovered: !insertErr,
  }
}

/**
 * Verifies live Auth user identity against Supabase and ensures a `public.profiles` row
 * exists for that verified user (coalescing concurrent in-flight recovery calls per client+user).
 */
export async function ensureVerifiedCallerProfile(
  client: ProfileRecoveryClient | null | undefined,
  expectedUserId?: string | null,
  options: { allowRecover?: boolean } = {}
): Promise<EnsureProfileResult> {
  if (!client) {
    return {
      ok: false,
      reason: 'offline',
      message: 'Supabase client is unavailable.',
    }
  }

  const cacheKey = `${expectedUserId || 'self'}:${options.allowRecover === false ? 'ro' : 'rw'}`
  let clientMap = inFlightByClient.get(client)
  if (!clientMap) {
    clientMap = new Map()
    inFlightByClient.set(client, clientMap)
  }

  const existingPromise = clientMap.get(cacheKey)
  if (existingPromise) {
    return existingPromise
  }

  const runPromise = runEnsureVerifiedCallerProfile(client, expectedUserId, options).finally(() => {
    clientMap?.delete(cacheKey)
  })
  clientMap.set(cacheKey, runPromise)
  return runPromise
}

function isShareBibleColumnOrGrantError(err: unknown): boolean {
  const { code, status, lower } = getErrorMeta(err)
  return (
    lower.includes('share_bible_progress') ||
    code === 'PGRST204' ||
    code === '42703' ||
    code === '42501' ||
    status === 403 ||
    lower.includes('permission denied') ||
    lower.includes('schema cache')
  )
}

function formatProfileUpdateError(err: unknown): string {
  const { code, status, lower, message } = getErrorMeta(err)
  if (
    code === '42501' ||
    status === 403 ||
    lower.includes('permission denied for table profiles')
  ) {
    return 'Permission denied for table profiles. Ensure authenticated SELECT and column UPDATE grants from Migration 010 and Migration 022 are applied in Supabase, and confirm your account is active.'
  }
  return message || 'Could not update your profile.'
}

/**
 * Safely updates only explicitly permitted profile fields for the verified Auth UID.
 * - Verifies caller identity via `ensureVerifiedCallerProfile` (`supabase.auth.getUser()`).
 * - Strips all non-editable/protected columns (roles, moderation fields, email, id).
 * - Handles pre-Migration-022 databases or missing column grants on `share_bible_progress`
 *   gracefully without blocking other profile or settings saves.
 */
export async function updateOwnProfileSafely(
  client: ProfileRecoveryClient | null | undefined,
  expectedUserId: string | null | undefined,
  patch: Record<string, unknown>
): Promise<SafeProfileUpdateResult> {
  const profileCheck = await ensureVerifiedCallerProfile(client, expectedUserId)
  if (!profileCheck.ok) {
    return { error: profileCheck.message, data: null }
  }
  const verifiedUid = profileCheck.user.id

  const allowedPatch: Record<string, unknown> = {}
  for (const key of EDITABLE_PROFILE_KEYS) {
    if (key in patch && patch[key] !== undefined) {
      allowedPatch[key] = patch[key]
    }
  }

  if (Object.keys(allowedPatch).length === 0) {
    return { error: null, data: profileCheck.profile }
  }

  const fromProfiles = client?.from('profiles')
  if (!fromProfiles?.update) {
    return { error: 'Profile update operation is unavailable on this client.', data: null }
  }

  const hasRemoteShareColumn = Object.prototype.hasOwnProperty.call(
    profileCheck.profile,
    'share_bible_progress'
  )
  const hasRemoteShowcaseColumns =
    Object.prototype.hasOwnProperty.call(profileCheck.profile, 'showcase_song_ids') &&
    Object.prototype.hasOwnProperty.call(profileCheck.profile, 'showcase_presentation_ids')

  const hasShowcaseKeysInPatch = 'showcase_song_ids' in allowedPatch || 'showcase_presentation_ids' in allowedPatch
  let workingPatch = { ...allowedPatch }
  let showcaseDeferredWarning = false
  if (!hasRemoteShowcaseColumns && hasShowcaseKeysInPatch) {
    delete workingPatch.showcase_song_ids
    delete workingPatch.showcase_presentation_ids
    showcaseDeferredWarning = true
    if (Object.keys(workingPatch).length === 0) {
      return {
        error: null,
        data: profileCheck.profile,
        warning:
          'Showcase selection saved locally on this device. Execute Migration 028 in Supabase SQL Editor to sync Top 9 showcase preferences globally.',
      }
    }
  }

  if (!hasRemoteShareColumn && 'share_bible_progress' in workingPatch) {
    const requestedShareValue = Boolean(workingPatch.share_bible_progress)
    const { share_bible_progress: _omit, ...corePatch } = workingPatch

    if (Object.keys(corePatch).length === 0) {
      return {
        error:
          'Cloud Bible progress sharing requires Migration 022 on Supabase. Your preference is saved locally on this device.',
        data: null,
      }
    }

    const { data: coreData, error: coreErr } = await fromProfiles
      .update(corePatch)
      .eq('id', verifiedUid)
      .select()
      .single()

    if (coreErr) {
      return { error: formatProfileUpdateError(coreErr), data: null }
    }

    return {
      error: null,
      data: coreData,
      warning: requestedShareValue
        ? 'Profile settings saved, but cloud Bible progress sharing requires Migration 022 in Supabase. Your sharing preference is saved locally on this device.'
        : showcaseDeferredWarning
          ? 'Profile saved locally; Migration 028 enables syncing Top 9 showcase selections across devices.'
          : null,
    }
  }

  let { data, error } = await fromProfiles
    .update(workingPatch)
    .eq('id', verifiedUid)
    .select()
    .single()

  if (
    error &&
    'share_bible_progress' in workingPatch &&
    isShareBibleColumnOrGrantError(error)
  ) {
    const requestedShareValue = Boolean(workingPatch.share_bible_progress)
    const { share_bible_progress: _omit, ...fallbackPatch } = workingPatch

    if (Object.keys(fallbackPatch).length === 0) {
      return { error: formatProfileUpdateError(error), data: null }
    }

    const retry = await fromProfiles
      .update(fallbackPatch)
      .eq('id', verifiedUid)
      .select()
      .single()

    if (!retry.error) {
      return {
        error: null,
        data: retry.data,
        warning: requestedShareValue
          ? 'Profile settings saved, but cloud Bible progress sharing was blocked by missing Migration 022 column permissions on Supabase. Your sharing preference is saved locally on this device.'
          : null,
      }
    }

    data = retry.data
    error = retry.error
  }

  if (
    error &&
    ('showcase_song_ids' in workingPatch || 'showcase_presentation_ids' in workingPatch) &&
    (getErrorMeta(error).code === '42703' ||
      getErrorMeta(error).code === 'PGRST204' ||
      getErrorMeta(error).code === '42501')
  ) {
    const { showcase_song_ids: _s1, showcase_presentation_ids: _s2, ...fallbackPatch } = workingPatch
    if (Object.keys(fallbackPatch).length === 0) {
      return {
        error: null,
        data: profileCheck.profile,
        warning: 'Showcase saved locally. Execute Migration 028 in Supabase SQL Editor for cloud Top 9 showcase sync.',
      }
    }
    const retry = await fromProfiles.update(fallbackPatch).eq('id', verifiedUid).select().single()
    if (!retry.error) {
      return {
        error: null,
        data: retry.data,
        warning: 'Profile saved, and Showcase saved locally (Migration 028 pending for cloud showcase sync).',
      }
    }
    data = retry.data
    error = retry.error
  }

  if (error) {
    return { error: formatProfileUpdateError(error), data: null }
  }

  return {
    error: null,
    data,
    ...(showcaseDeferredWarning
      ? { warning: 'Profile saved; Showcase selection saved locally until Migration 028 is applied.' }
      : {}),
  }
}
