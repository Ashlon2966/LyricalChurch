import { getShareOrigin } from '../lib/appOrigin.ts'
import { getSupabaseErrorMessage, supabase } from '../lib/supabase.ts'
import { fetchPublicCreatorsMap } from './communityStore.ts'
import type { PublicCreatorProfile } from '../types/database.ts'

export interface LiveRemoteSessionRecord {
  id: string
  presentation_id: string
  host_user_id: string
  remote_code: string
  current_slide_index: number
  is_blackout: boolean
  countdown_seconds_remaining: number
  countdown_running: boolean
  is_active: boolean
  updated_at: string
}

export interface CollaborationInviteRecord {
  id: string
  workspace_id: string | null
  presentation_id: string | null
  invited_email: string
  token: string
  role: 'view' | 'edit' | 'manage'
  status: 'pending' | 'accepted' | 'revoked' | 'declined'
  invited_by: string
  accepted_by: string | null
  created_at: string
}

export interface ActiveCollaboratorRow {
  id: string
  resource_type: 'presentation' | 'song' | 'workspace'
  resource_id: string
  user_id: string
  cursor_color: string
  last_seen_at: string
  profile?: PublicCreatorProfile
}

const REMOTE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'

export function generateRemotePairingCode(length = 6): string {
  let out = ''
  for (let i = 0; i < length; i += 1) {
    out += REMOTE_ALPHABET[Math.floor(Math.random() * REMOTE_ALPHABET.length)]
  }
  return out
}

export function normalizeRemoteCode(raw: string): string {
  const trimmed = raw.trim()
  if (!trimmed) return ''
  const pathMatch = trimmed.match(/\/remote\/([A-Za-z0-9]{4,12})/i)
  if (pathMatch) return pathMatch[1].toUpperCase()
  return trimmed.replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(0, 10)
}

export function parseJoinSessionInput(raw: string): {
  kind: 'empty' | 'remote_code' | 'invite_token' | 'deck_id'
  value: string
  deckIdHint: string | null
} {
  const trimmed = raw.trim()
  if (!trimmed) return { kind: 'empty', value: '', deckIdHint: null }

  let deckIdHint: string | null = null
  const deckQueryMatch = trimmed.match(/[?&]deck=([0-9a-f-]{36})/i)
  if (deckQueryMatch) deckIdHint = deckQueryMatch[1]

  const remoteMatch = trimmed.match(/\/remote\/([A-Za-z0-9]{4,12})/i)
  if (remoteMatch) {
    return { kind: 'remote_code', value: remoteMatch[1].toUpperCase(), deckIdHint }
  }

  const inviteMatch = trimmed.match(/[?&]invite=([A-Za-z0-9_-]{8,})/i)
  if (inviteMatch) {
    return { kind: 'invite_token', value: inviteMatch[1], deckIdHint }
  }

  const studioPathMatch = trimmed.match(/\/studio\/([0-9a-f-]{36})/i)
  if (studioPathMatch) {
    return { kind: 'deck_id', value: studioPathMatch[1], deckIdHint: studioPathMatch[1] }
  }

  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(trimmed)) {
    return { kind: 'deck_id', value: trimmed, deckIdHint: trimmed }
  }

  const cleanedAlphaNum = trimmed.replace(/[^A-Za-z0-9]/g, '')
  if (cleanedAlphaNum.length >= 16) {
    return { kind: 'invite_token', value: cleanedAlphaNum, deckIdHint }
  }

  if (cleanedAlphaNum.length >= 4 && cleanedAlphaNum.length <= 10) {
    return { kind: 'remote_code', value: cleanedAlphaNum.toUpperCase(), deckIdHint }
  }

  return { kind: 'invite_token', value: trimmed, deckIdHint }
}

export function buildMobileRemoteUrl(code: string, deckId?: string | null): string {
  const cleanCode = normalizeRemoteCode(code)
  const origin = getShareOrigin()
  return deckId
    ? `${origin}/remote/${encodeURIComponent(cleanCode)}?deck=${encodeURIComponent(deckId)}`
    : `${origin}/remote/${encodeURIComponent(cleanCode)}`
}

export async function startLiveRemoteSession(params: {
  presentationId: string
  hostUserId: string
  currentSlideIndex: number
}): Promise<{
  ok: boolean
  code: string | null
  remoteUrl: string | null
  error?: string
}> {
  const code = generateRemotePairingCode(6)
  if (!supabase) {
    return {
      ok: true,
      code,
      remoteUrl: buildMobileRemoteUrl(code, params.presentationId),
    }
  }
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return {
      ok: false,
      code: null,
      remoteUrl: null,
      error: 'You are currently offline. Connect to the internet to pair a mobile remote.',
    }
  }

  try {
    // Deactivate previous active remote sessions for this host & deck
    await supabase
      .from('live_presentation_sessions')
      .update({ is_active: false })
      .eq('presentation_id', params.presentationId)
      .eq('host_user_id', params.hostUserId)
      .eq('is_active', true)

    const { error } = await supabase.from('live_presentation_sessions').insert({
      presentation_id: params.presentationId,
      host_user_id: params.hostUserId,
      remote_code: code,
      current_slide_index: Math.max(0, params.currentSlideIndex),
      is_blackout: false,
      countdown_seconds_remaining: 0,
      countdown_running: false,
      is_active: true,
    })

    if (error) {
      return {
        ok: false,
        code: null,
        remoteUrl: null,
        error: getSupabaseErrorMessage(error, 'Could not start live remote session.'),
      }
    }

    return {
      ok: true,
      code,
      remoteUrl: buildMobileRemoteUrl(code, params.presentationId),
    }
  } catch (err) {
    return {
      ok: false,
      code: null,
      remoteUrl: null,
      error: getSupabaseErrorMessage(err, 'Could not start live remote session.'),
    }
  }
}

export async function lookupLiveRemoteSession(params: {
  code: string
  userId?: string | null
}): Promise<{
  ok: boolean
  session: LiveRemoteSessionRecord | null
  requiresAuth?: boolean
  error?: string
}> {
  const cleanCode = normalizeRemoteCode(params.code)
  if (!cleanCode) {
    return { ok: false, session: null, error: 'Enter a valid 6-character pairing code.' }
  }
  if (!supabase) {
    return { ok: false, session: null, error: 'Remote pairing requires Supabase connectivity.' }
  }

  try {
    const { data, error } = await supabase
      .from('live_presentation_sessions')
      .select(
        'id, presentation_id, host_user_id, remote_code, current_slide_index, is_blackout, countdown_seconds_remaining, countdown_running, is_active, updated_at'
      )
      .eq('remote_code', cleanCode)
      .eq('is_active', true)
      .order('updated_at', { ascending: false })
      .limit(1)
      .maybeSingle()

    if (error) {
      return {
        ok: false,
        session: null,
        error: getSupabaseErrorMessage(error, 'Could not verify pairing code.'),
      }
    }

    if (!data) {
      if (!params.userId) {
        return {
          ok: false,
          session: null,
          requiresAuth: true,
          error:
            'No public remote session matched this code. If the presentation is private, sign in on this mobile device with your worship team account.',
        }
      }
      return {
        ok: false,
        session: null,
        error:
          'Active remote session not found or you do not have access to this presentation. Ask the host to tap Remote and generate a fresh code.',
      }
    }

    return { ok: true, session: data as LiveRemoteSessionRecord }
  } catch (err) {
    return {
      ok: false,
      session: null,
      error: getSupabaseErrorMessage(err, 'Could not connect to live remote session.'),
    }
  }
}

export async function broadcastLiveSessionEvent(params: {
  presentationId: string
  event: 'session_ended'
  payload: Record<string, unknown>
}): Promise<void> {
  if (typeof BroadcastChannel !== 'undefined') {
    try {
      const bc = new BroadcastChannel(`lc-live:${params.presentationId}`)
      bc.postMessage({ type: params.event, ...params.payload })
      bc.close()
    } catch {
      // Ignore BroadcastChannel errors in restricted contexts
    }
  }
  if (!supabase || (typeof navigator !== 'undefined' && !navigator.onLine)) return

  const topicName = `live:${params.presentationId}`
  const existingChannel = supabase
    .getChannels?.()
    .find((ch) => ch.topic === topicName || ch.topic === `realtime:${topicName}`)

  // Reuse an already-subscribed live channel in the current tab without tearing it down
  if (existingChannel && existingChannel.state === 'joined') {
    try {
      await existingChannel.send({ type: 'broadcast', event: params.event, payload: params.payload })
      return
    } catch {
      // Fall through to ephemeral broadcast if existing send fails
    }
  }

  const channel = supabase.channel(topicName)
  try {
    await new Promise<void>((resolve) => {
      let settled = false
      const finish = () => {
        if (settled) return
        settled = true
        resolve()
      }
      const timeout = setTimeout(finish, 1800)
      channel.subscribe((status) => {
        if (status === 'SUBSCRIBED') {
          clearTimeout(timeout)
          void channel
            .send({ type: 'broadcast', event: params.event, payload: params.payload })
            .finally(finish)
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
          clearTimeout(timeout)
          finish()
        }
      })
    })
  } finally {
    if (!existingChannel || existingChannel !== channel) {
      void supabase.removeChannel(channel)
    }
  }
}

export async function endLiveRemoteSession(params: {
  presentationId: string
  hostUserId: string
  code?: string | null
}): Promise<{ ok: boolean; error?: string }> {
  const cleanCode = params.code ? normalizeRemoteCode(params.code) : null
  if (!supabase) {
    await broadcastLiveSessionEvent({
      presentationId: params.presentationId,
      event: 'session_ended',
      payload: { presentationId: params.presentationId, code: cleanCode, endedAt: new Date().toISOString() },
    })
    return { ok: true }
  }
  try {
    let q = supabase
      .from('live_presentation_sessions')
      .update({ is_active: false })
      .eq('presentation_id', params.presentationId)
      .eq('is_active', true)
    if (cleanCode) {
      q = q.eq('remote_code', cleanCode)
    } else {
      q = q.eq('host_user_id', params.hostUserId)
    }
    const { data: updatedRows, error } = await q.select('id, remote_code')
    if (error) {
      return { ok: false, error: getSupabaseErrorMessage(error, 'Could not end live remote session.') }
    }

    if (!updatedRows || updatedRows.length === 0) {
      if (cleanCode) {
        const { data: existing } = await supabase
          .from('live_presentation_sessions')
          .select('id, host_user_id, is_active')
          .eq('presentation_id', params.presentationId)
          .eq('remote_code', cleanCode)
          .limit(1)
          .maybeSingle()
        if (existing && existing.is_active && existing.host_user_id !== params.hostUserId) {
          return {
            ok: false,
            error:
              'Only the host who created this pairing code can terminate its active database session.',
          }
        }
      }
    }

    await broadcastLiveSessionEvent({
      presentationId: params.presentationId,
      event: 'session_ended',
      payload: {
        presentationId: params.presentationId,
        code: cleanCode,
        endedAt: new Date().toISOString(),
      },
    })
    return { ok: true }
  } catch (err) {
    return { ok: false, error: getSupabaseErrorMessage(err, 'Could not end live remote session.') }
  }
}

export async function upsertCollaborationPresence(params: {
  resourceType: 'presentation' | 'song' | 'workspace'
  resourceId: string
  userId: string
  cursorColor: string
}): Promise<void> {
  if (!supabase || (typeof navigator !== 'undefined' && !navigator.onLine)) return
  try {
    await supabase.from('collaboration_sessions').upsert(
      {
        resource_type: params.resourceType,
        resource_id: params.resourceId,
        user_id: params.userId,
        cursor_color: params.cursorColor,
        active_slide_id: null,
        last_seen_at: new Date().toISOString(),
      },
      { onConflict: 'resource_type,resource_id,user_id' }
    )
  } catch {
    // non-fatal presence heartbeat
  }
}

export async function leaveCollaborationPresence(params: {
  resourceType: 'presentation' | 'song' | 'workspace'
  resourceId: string
  userId: string
}): Promise<void> {
  if (!supabase) return
  try {
    await supabase
      .from('collaboration_sessions')
      .delete()
      .eq('resource_type', params.resourceType)
      .eq('resource_id', params.resourceId)
      .eq('user_id', params.userId)
  } catch {
    // non-fatal cleanup
  }
}

export async function fetchActiveCollaborators(
  resourceType?: 'presentation' | 'song' | 'workspace',
  resourceId?: string
): Promise<ActiveCollaboratorRow[]> {
  if (!supabase) return []
  try {
    const cutoffIso = new Date(Date.now() - 20 * 60 * 1000).toISOString()
    let q = supabase
      .from('collaboration_sessions')
      .select('id, resource_type, resource_id, user_id, cursor_color, last_seen_at')
      .gte('last_seen_at', cutoffIso)
      .order('last_seen_at', { ascending: false })
      .limit(30)

    if (resourceType) q = q.eq('resource_type', resourceType)
    if (resourceId) q = q.eq('resource_id', resourceId)

    const { data, error } = await q
    if (error || !data) return []

    const rows = data as ActiveCollaboratorRow[]
    const profiles = await fetchPublicCreatorsMap(rows.map((r) => r.user_id))
    return rows.map((r) => ({ ...r, profile: profiles[r.user_id] }))
  } catch {
    return []
  }
}

export async function createPresentationCollabInvitation(params: {
  presentationId: string
  invitedBy: string
  invitedEmail: string
  role: 'view' | 'edit' | 'manage'
  workspaceId?: string | null
}): Promise<{
  ok: boolean
  invitation?: CollaborationInviteRecord
  inviteUrl?: string
  error?: string
}> {
  if (!supabase) {
    return { ok: false, error: 'Supabase connection is required to create collaboration invitations.' }
  }
  const cleanEmail = params.invitedEmail.trim().toLowerCase()
  if (!cleanEmail || !cleanEmail.includes('@')) {
    return { ok: false, error: 'Enter the teammate’s registered email address to grant edit/view access.' }
  }

  try {
    const { data, error } = await supabase
      .from('invitations')
      .insert({
        presentation_id: params.presentationId,
        workspace_id: params.workspaceId ?? null,
        invited_email: cleanEmail,
        role: params.role,
        status: 'pending',
        invited_by: params.invitedBy,
      })
      .select('id, workspace_id, presentation_id, invited_email, token, role, status, invited_by, accepted_by, created_at')
      .single()

    if (error || !data) {
      return {
        ok: false,
        error: getSupabaseErrorMessage(
          error,
          'Could not create collaboration session invite. Make sure the presentation is synced to cloud first.'
        ),
      }
    }

    const inv = data as CollaborationInviteRecord
    const inviteUrl = `${getShareOrigin()}/collaboration?invite=${encodeURIComponent(inv.token)}&deck=${encodeURIComponent(params.presentationId)}`
    return { ok: true, invitation: inv, inviteUrl }
  } catch (err) {
    return {
      ok: false,
      error: getSupabaseErrorMessage(err, 'Failed to create collaboration session invite.'),
    }
  }
}

export async function acceptCollaborationInvitation(params: {
  token: string
  userId: string
}): Promise<{
  ok: boolean
  presentationId: string | null
  workspaceId: string | null
  error?: string
}> {
  if (!supabase) {
    return { ok: false, presentationId: null, workspaceId: null, error: 'Supabase unavailable.' }
  }

  try {
    // Prefer secure SECURITY DEFINER RPC (supports shareable empty-email invites and adds workspace_members safely)
    const cleanToken = params.token.trim()
    const { data: rpcRes, error: rpcErr } = await supabase.rpc('accept_collaboration_invitation_by_token', {
      p_token: cleanToken,
    })
    const row = (Array.isArray(rpcRes) ? rpcRes[0] : rpcRes) as {
      invitation_id?: string
      presentation_id?: string | null
      workspace_id?: string | null
      role?: string
    } | null
    if (!rpcErr && row?.invitation_id) {
      return {
        ok: true,
        presentationId: row.presentation_id ?? null,
        workspaceId: row.workspace_id ?? null,
      }
    }
    if (rpcErr) {
      const rpcErrCode = (rpcErr as { code?: string }).code ?? ''
      const rpcErrMsg = (rpcErr as { message?: string }).message ?? ''
      const missingRpc =
        rpcErrCode === '42883' ||
        rpcErrCode === 'PGRST202' ||
        /could not find the function/i.test(rpcErrMsg)
      if (!missingRpc) {
        return {
          ok: false,
          presentationId: null,
          workspaceId: null,
          error: getSupabaseErrorMessage(rpcErr, 'Could not accept collaboration invitation.'),
        }
      }
    }

    const { data: inv, error: findErr } = await supabase
      .from('invitations')
      .select('id, workspace_id, presentation_id, role, status, invited_email')
      .eq('token', cleanToken)
      .maybeSingle()

    if (findErr || !inv) {
      return {
        ok: false,
        presentationId: null,
        workspaceId: null,
        error:
          'Invitation not found or restricted to another teammate’s email. Ensure you are signed in with the invited email address.',
      }
    }

    if (inv.status === 'revoked' || inv.status === 'declined') {
      return {
        ok: false,
        presentationId: null,
        workspaceId: null,
        error: `This invitation was ${inv.status}.`,
      }
    }

    if (inv.status === 'pending') {
      const { error: updErr } = await supabase
        .from('invitations')
        .update({ status: 'accepted', accepted_by: params.userId })
        .eq('id', inv.id)

      if (updErr) {
        return {
          ok: false,
          presentationId: null,
          workspaceId: null,
          error: getSupabaseErrorMessage(
            updErr,
            'Could not accept invitation. Sign in using the email address specified in the invitation.'
          ),
        }
      }
    }

    if (inv.workspace_id) {
      await supabase.from('workspace_members').upsert({
        workspace_id: inv.workspace_id,
        user_id: params.userId,
        role: inv.role === 'manage' ? 'admin' : inv.role === 'edit' ? 'editor' : 'viewer',
      })
    }

    return {
      ok: true,
      presentationId: (inv.presentation_id as string | null) ?? null,
      workspaceId: (inv.workspace_id as string | null) ?? null,
    }
  } catch (err) {
    return {
      ok: false,
      presentationId: null,
      workspaceId: null,
      error: getSupabaseErrorMessage(err, 'Failed to accept collaboration invitation.'),
    }
  }
}
