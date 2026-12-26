import { getSupabaseErrorMessage, supabase } from '../lib/supabase.ts'

export type DeletionResourceType =
  | 'song'
  | 'song_version'
  | 'template'
  | 'presentation'
  | 'ministry'
  | 'prayer'
  | 'quote'
  | 'testimony'

export type DeletionRequestStatus = 'pending' | 'approved' | 'rejected' | 'cancelled'

export interface DeletionRequestRecord {
  id: string
  resource_type: DeletionResourceType
  resource_id: string
  resource_title: string
  creator_id: string | null
  creator_display_name: string
  requested_by: string
  requester_display_name: string
  reason: string
  status: DeletionRequestStatus
  reviewed_by: string | null
  review_note: string
  reviewed_at: string | null
  executed_at: string | null
  execution_summary: Record<string, unknown>
  created_at: string
  updated_at: string
}

export function validateDeletionRequestReason(reason: string): { ok: boolean; clean: string; error?: string } {
  const clean = (reason || '').trim()
  if (clean.length < 5) {
    return {
      ok: false,
      clean,
      error: 'Please enter a deletion reason (at least 5 characters) for governance review.',
    }
  }
  if (clean.length > 600) {
    return { ok: false, clean: clean.slice(0, 600), error: 'Reason must be 600 characters or fewer.' }
  }
  return { ok: true, clean }
}

export async function fetchDeletionRequests(): Promise<{
  requests: DeletionRequestRecord[]
  migration032Ready: boolean
  error: string | null
}> {
  if (!supabase) return { requests: [], migration032Ready: false, error: null }
  const { data, error } = await supabase
    .from('deletion_requests')
    .select('*')
    .order('created_at', { ascending: false })

  if (error) {
    const msg = error.message || ''
    if (/deletion_requests/i.test(msg) && /does not exist|schema cache/i.test(msg)) {
      return { requests: [], migration032Ready: false, error: null }
    }
    return { requests: [], migration032Ready: false, error: getSupabaseErrorMessage(error) }
  }

  return {
    requests: (data ?? []) as DeletionRequestRecord[],
    migration032Ready: true,
    error: null,
  }
}

export async function submitDeletionRequest(params: {
  resourceType: DeletionResourceType
  resourceId: string
  reason: string
}): Promise<{ request: DeletionRequestRecord | null; error: string | null }> {
  const check = validateDeletionRequestReason(params.reason)
  if (!check.ok) {
    return { request: null, error: check.error || 'Invalid deletion reason.' }
  }
  if (!params.resourceId.trim()) {
    return { request: null, error: 'Resource ID is required.' }
  }
  if (!supabase) {
    return { request: null, error: 'Supabase is required to submit a deletion review request.' }
  }

  const { data, error } = await supabase.rpc('submit_deletion_request', {
    p_resource_type: params.resourceType,
    p_resource_id: params.resourceId.trim(),
    p_reason: check.clean,
  })

  if (error) {
    const msg = error.message || ''
    if (/submit_deletion_request/i.test(msg) && /schema cache|does not exist|could not find the function/i.test(msg)) {
      return {
        request: null,
        error: 'Deletion review workflow requires Migration 032 to be executed in Supabase first.',
      }
    }
    return { request: null, error: getSupabaseErrorMessage(error, 'Could not submit deletion request.') }
  }

  return { request: (data as DeletionRequestRecord) ?? null, error: null }
}

export async function reviewDeletionRequest(params: {
  requestId: string
  decision: 'approved' | 'rejected'
  reviewNote?: string
}): Promise<{ request: DeletionRequestRecord | null; error: string | null }> {
  if (!supabase) return { request: null, error: 'Supabase is not configured.' }
  const { data, error } = await supabase.rpc('review_deletion_request', {
    p_request_id: params.requestId,
    p_decision: params.decision,
    p_review_note: (params.reviewNote || '').trim(),
  })
  if (error) {
    return {
      request: null,
      error: getSupabaseErrorMessage(
        error,
        'Only the permanent Owner or an authorized Superadmin may approve or execute permanent deletions.'
      ),
    }
  }
  return { request: (data as DeletionRequestRecord) ?? null, error: null }
}

export async function cancelDeletionRequest(
  requestId: string
): Promise<{ request: DeletionRequestRecord | null; error: string | null }> {
  if (!supabase) return { request: null, error: 'Supabase is not configured.' }
  const { data, error } = await supabase.rpc('cancel_deletion_request', {
    p_request_id: requestId,
  })
  if (error) {
    return { request: null, error: getSupabaseErrorMessage(error, 'Could not cancel deletion request.') }
  }
  return { request: (data as DeletionRequestRecord) ?? null, error: null }
}
