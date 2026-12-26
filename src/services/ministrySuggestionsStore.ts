import { getSupabaseErrorMessage, supabase } from '../lib/supabase.ts'
import { getBibleLocalKV, setBibleLocalKV } from './localCache.ts'

export type MinistrySuggestionStatus = 'pending' | 'approved' | 'rejected'

export interface MinistrySuggestionRecord {
  id: string
  suggestion_type: 'new' | 'edit'
  target_ministry_id: string | null
  target_ministry_name: string
  proposed_name: string
  proposed_description: string
  proposed_color: string
  reason: string
  status: MinistrySuggestionStatus
  submitted_by: string
  submitter_name?: string
  submitter_username?: string
  reviewed_by: string | null
  review_note: string
  reviewed_at: string | null
  created_at: string
  updated_at: string
}

const LOCAL_MINISTRY_SUGGESTIONS_KEY = 'lyricalchurch:ministry_suggestions_local_v1'

export function validateMinistrySuggestionInput(input: {
  suggestionType: 'new' | 'edit'
  targetMinistryId?: string | null
  proposedName: string
  reason: string
}): { ok: boolean; error?: string } {
  const cleanName = (input.proposedName || '').trim()
  const cleanReason = (input.reason || '').trim()
  if (cleanName.length < 2 || cleanName.length > 80) {
    return { ok: false, error: 'Ministry name must be between 2 and 80 characters.' }
  }
  if (cleanReason.length < 5) {
    return { ok: false, error: 'Please explain why this ministry suggestion or change is needed (at least 5 characters).' }
  }
  if (input.suggestionType === 'edit' && !input.targetMinistryId?.trim()) {
    return { ok: false, error: 'Select the existing ministry you are proposing to update.' }
  }
  return { ok: true }
}

export async function fetchUserMinistrySuggestions(userId: string): Promise<MinistrySuggestionRecord[]> {
  if (!userId) return []
  const local = ((await getBibleLocalKV<MinistrySuggestionRecord[]>(LOCAL_MINISTRY_SUGGESTIONS_KEY)) ?? []).filter(
    (s) => s.submitted_by === userId
  )
  if (supabase && (typeof navigator === 'undefined' || navigator.onLine !== false)) {
    const { data, error } = await supabase
      .from('ministry_suggestions')
      .select('*')
      .eq('submitted_by', userId)
      .order('created_at', { ascending: false })
    if (!error && Array.isArray(data)) {
      return data as MinistrySuggestionRecord[]
    }
  }
  return local.sort((a, b) => b.created_at.localeCompare(a.created_at))
}

export async function fetchAdminMinistrySuggestions(): Promise<{
  suggestions: MinistrySuggestionRecord[]
  migration031Ready: boolean
  error: string | null
}> {
  if (!supabase) return { suggestions: [], migration031Ready: false, error: null }
  const { data, error } = await supabase
    .from('ministry_suggestions')
    .select('*')
    .order('created_at', { ascending: false })

  if (error) {
    const msg = error.message || ''
    const missingTable = /ministry_suggestions/i.test(msg) && /does not exist|schema cache/i.test(msg)
    if (missingTable) {
      const local = (await getBibleLocalKV<MinistrySuggestionRecord[]>(LOCAL_MINISTRY_SUGGESTIONS_KEY)) ?? []
      return { suggestions: local, migration031Ready: false, error: null }
    }
    return { suggestions: [], migration031Ready: false, error: getSupabaseErrorMessage(error) }
  }

  const rows = (data ?? []) as MinistrySuggestionRecord[]
  const submitterIds = Array.from(new Set(rows.map((r) => r.submitted_by).filter(Boolean)))
  if (submitterIds.length > 0) {
    try {
      const { data: profs } = await supabase
        .from('profiles')
        .select('id, display_name, username')
        .in('id', submitterIds)
      if (Array.isArray(profs)) {
        const byId = new Map<string, { display_name?: string; username?: string }>()
        for (const p of profs) byId.set(p.id, p)
        for (const row of rows) {
          const p = byId.get(row.submitted_by)
          if (p) {
            row.submitter_name = p.display_name || undefined
            row.submitter_username = p.username || undefined
          }
        }
      }
    } catch {
      // ignore optional profile enrichment failures cleanly
    }
  }
  return { suggestions: rows, migration031Ready: true, error: null }
}

export async function submitMinistrySuggestion(input: {
  userId: string
  suggestionType: 'new' | 'edit'
  targetMinistryId?: string | null
  targetMinistryName?: string
  proposedName: string
  proposedDescription: string
  proposedColor: string
  reason: string
}): Promise<{ suggestion: MinistrySuggestionRecord | null; error: string | null }> {
  const check = validateMinistrySuggestionInput(input)
  if (!check.ok) {
    return { suggestion: null, error: check.error || 'Invalid ministry suggestion.' }
  }

  const cleanColor = /^#[0-9a-fA-F]{6}$/.test(input.proposedColor) ? input.proposedColor : '#8B5CF6'
  const cleanName = input.proposedName.trim()
  const cleanDesc = input.proposedDescription.trim()
  const cleanReason = input.reason.trim()

  if (supabase && (typeof navigator === 'undefined' || navigator.onLine !== false)) {
    const { data, error } = await supabase
      .from('ministry_suggestions')
      .insert({
        suggestion_type: input.suggestionType,
        target_ministry_id: input.suggestionType === 'edit' ? (input.targetMinistryId ?? null) : null,
        target_ministry_name: input.suggestionType === 'edit' ? (input.targetMinistryName ?? '') : '',
        proposed_name: cleanName,
        proposed_description: cleanDesc,
        proposed_color: cleanColor,
        reason: cleanReason,
        status: 'pending',
        submitted_by: input.userId,
      })
      .select('*')
      .single()

    if (!error && data) {
      return { suggestion: data as MinistrySuggestionRecord, error: null }
    }
    const msg = error?.message || ''
    const missing031 = /ministry_suggestions/i.test(msg) && /does not exist|schema cache/i.test(msg)
    if (!missing031) {
      return { suggestion: null, error: getSupabaseErrorMessage(error, 'Could not submit ministry suggestion.') }
    }
  }

  const now = new Date().toISOString()
  const localRecord: MinistrySuggestionRecord = {
    id: crypto.randomUUID(),
    suggestion_type: input.suggestionType,
    target_ministry_id: input.suggestionType === 'edit' ? (input.targetMinistryId ?? null) : null,
    target_ministry_name: input.suggestionType === 'edit' ? (input.targetMinistryName ?? '') : '',
    proposed_name: cleanName,
    proposed_description: cleanDesc,
    proposed_color: cleanColor,
    reason: cleanReason,
    status: 'pending',
    submitted_by: input.userId,
    reviewed_by: null,
    review_note: '',
    reviewed_at: null,
    created_at: now,
    updated_at: now,
  }
  const existing = (await getBibleLocalKV<MinistrySuggestionRecord[]>(LOCAL_MINISTRY_SUGGESTIONS_KEY)) ?? []
  await setBibleLocalKV(LOCAL_MINISTRY_SUGGESTIONS_KEY, [localRecord, ...existing])
  return { suggestion: localRecord, error: null }
}

export async function reviewMinistrySuggestion(
  suggestionId: string,
  decision: 'approved' | 'rejected',
  reviewNote = '',
  applyChanges = true
): Promise<{ error: string | null }> {
  if (!supabase) return { error: 'Supabase is not configured.' }
  const { error } = await supabase.rpc('review_ministry_suggestion', {
    p_suggestion_id: suggestionId,
    p_decision: decision,
    p_review_note: reviewNote.trim(),
    p_apply_changes: applyChanges,
  })
  if (!error) {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('lc-ministries-updated'))
    }
    return { error: null }
  }
  return { error: getSupabaseErrorMessage(error, 'Could not review ministry suggestion.') }
}
