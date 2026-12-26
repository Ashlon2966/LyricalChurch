// Supabase Edge Function: Privileged Auth Admin Operations
// Uses SUPABASE_SERVICE_ROLE_KEY strictly on the server side (never in frontend code).
// Deploy with: supabase functions deploy admin-auth
// Requires Edge Function secrets: SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

const DEFAULT_ALLOWED_ORIGIN = 'https://lyrical-church.vercel.app'

function buildCorsHeaders(req: Request): Record<string, string> {
  const configuredOrigin = Deno.env.get('APP_ORIGIN')?.trim()
  const allowedOrigins = new Set([
    DEFAULT_ALLOWED_ORIGIN,
    'https://www.lyricalchurch.ashy404.cv',
    'https://lyricalchurch.ashy404.cv',
    ...(configuredOrigin ? [configuredOrigin] : []),
    'http://localhost:5173',
    'http://127.0.0.1:5173',
  ])
  const requestOrigin = req.headers.get('Origin')?.trim() ?? ''
  const allowedOrigin = allowedOrigins.has(requestOrigin) ? requestOrigin : DEFAULT_ALLOWED_ORIGIN

  return {
    'Access-Control-Allow-Origin': allowedOrigin,
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    Vary: 'Origin',
  }
}

function jsonResponse(
  payload: Record<string, unknown>,
  status: number,
  corsHeaders: Record<string, string>
): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })
}

Deno.serve(async (req) => {
  const corsHeaders = buildCorsHeaders(req)

  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders })
  }
  if (req.method !== 'POST') {
    return jsonResponse({ error: 'Method not allowed.' }, 405, corsHeaders)
  }

  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL')
    const anonKey = Deno.env.get('SUPABASE_ANON_KEY')
    const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
    if (!supabaseUrl || !anonKey || !serviceRoleKey) {
      return jsonResponse({ error: 'Server secrets not configured.' }, 500, corsHeaders)
    }

    const authHeader = req.headers.get('Authorization')?.trim() ?? ''
    const bearerMatch = /^Bearer\s+(.+)$/i.exec(authHeader)
    if (!bearerMatch?.[1]) {
      return jsonResponse({ error: 'Missing or malformed Authorization header.' }, 401, corsHeaders)
    }
    const callerJwt = bearerMatch[1].trim()

    // 1. Verify caller identity with their explicit JWT
    const userClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: `Bearer ${callerJwt}` } },
    })
    const {
      data: { user: caller },
      error: callerErr,
    } = await userClient.auth.getUser(callerJwt)
    if (callerErr || !caller) {
      return jsonResponse({ error: 'Unauthorized caller.' }, 401, corsHeaders)
    }

    // 2. Verify caller database-backed Owner / Superadmin privileges
    const [{ data: isSuperAdmin, error: roleErr }, { data: isOwner, error: ownerRoleErr }] =
      await Promise.all([
        userClient.rpc('is_super_admin', { uid: caller.id }),
        userClient.rpc('is_platform_owner', { uid: caller.id }),
      ])
    const callerIsOwner = isOwner === true
    const callerIsSuperAdmin = isSuperAdmin === true || callerIsOwner
    if (roleErr || ownerRoleErr || !callerIsSuperAdmin) {
      return jsonResponse({ error: 'Forbidden: Super Admin or Owner role required.' }, 403, corsHeaders)
    }

    let parsedBody: unknown
    try {
      parsedBody = await req.json()
    } catch {
      return jsonResponse({ error: 'Invalid JSON request body.' }, 400, corsHeaders)
    }
    if (!parsedBody || typeof parsedBody !== 'object' || Array.isArray(parsedBody)) {
      return jsonResponse({ error: 'Request body must be a JSON object.' }, 400, corsHeaders)
    }

    const body = parsedBody as {
      action?: 'delete_user' | 'update_auth_ban'
      targetUserId?: string
      banDuration?: string
    }
    const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
    if (typeof body.targetUserId !== 'string' || !uuidRegex.test(body.targetUserId)) {
      return jsonResponse({ error: 'A valid targetUserId UUID is required.' }, 400, corsHeaders)
    }
    if (body.action !== 'delete_user' && body.action !== 'update_auth_ban') {
      return jsonResponse({ error: 'Unsupported action.' }, 400, corsHeaders)
    }
    if (body.targetUserId === caller.id) {
      return jsonResponse({ error: 'Cannot perform destructive auth action on self.' }, 400, corsHeaders)
    }

    // Only the permanent Owner may permanently delete Auth accounts
    if (body.action === 'delete_user' && !callerIsOwner) {
      return jsonResponse(
        { error: 'Forbidden: Only the permanent Owner may permanently delete Auth users.' },
        403,
        corsHeaders
      )
    }

    // 3. Perform privileged Auth Admin action using service_role key
    const adminClient = createClient(supabaseUrl, serviceRoleKey)

    // Ensure platform_owner / super_admin accounts (including slots 1-5) cannot be deleted or banned via this function
    const [
      { data: targetRoles, error: targetRoleErr },
      { data: ownerRow, error: ownerErr },
      { data: targetSlotRow, error: slotErr },
    ] = await Promise.all([
      adminClient.from('user_roles').select('role').eq('user_id', body.targetUserId),
      adminClient.from('platform_owner').select('owner_user_id').maybeSingle(),
      adminClient.from('superadmin_slots').select('slot_number').eq('user_id', body.targetUserId).maybeSingle(),
    ])
    if (targetRoleErr || ownerErr || slotErr || !ownerRow?.owner_user_id) {
      console.error('Role verification lookup failed:', targetRoleErr || ownerErr || slotErr)
      return jsonResponse({ error: 'Unable to verify target account governance status.' }, 500, corsHeaders)
    }
    if (ownerRow.owner_user_id === body.targetUserId) {
      return jsonResponse({ error: 'The permanent Owner account is immutable and protected.' }, 403, corsHeaders)
    }
    if (
      targetSlotRow?.slot_number != null ||
      (targetRoles ?? []).some((r) => r.role === 'owner' || r.role === 'super_admin')
    ) {
      return jsonResponse({ error: 'Revoke super_admin role before altering this auth account.' }, 400, corsHeaders)
    }

    let duration = 'none'
    if (body.action === 'delete_user') {
      const { error: delErr } = await adminClient.auth.admin.deleteUser(body.targetUserId)
      if (delErr) throw delErr
    } else {
      duration = typeof body.banDuration === 'string' && body.banDuration ? body.banDuration : 'none'
      if (!/^(none|[1-9][0-9]{0,6}(h|m|s))$/.test(duration)) {
        return jsonResponse({ error: 'Invalid banDuration format.' }, 400, corsHeaders)
      }
      const { error: updErr } = await adminClient.auth.admin.updateUserById(body.targetUserId, {
        ban_duration: duration,
      })
      if (updErr) throw updErr
    }

    // Record exact responsible caller directly in Owner-only platform_audit_logs
    const { error: auditErr } = await adminClient.from('platform_audit_logs').insert({
      actor_id: caller.id,
      guest_identifier: '',
      actor_type: callerIsOwner ? 'owner' : 'superadmin',
      action: `auth_admin_${body.action}`,
      entity_table: 'auth.users',
      entity_id: body.targetUserId,
      before_data: {},
      after_data:
        body.action === 'update_auth_ban'
          ? { action: body.action, ban_duration: duration }
          : { action: body.action },
      source_context: 'edge_function_admin_auth',
      status: 'success',
    })
    if (auditErr) {
      console.error('Failed to record platform_audit_logs for admin-auth:', auditErr)
    }

    // Only emit non-Owner-sensitive operational ban notice to activity_logs
    if (body.action === 'update_auth_ban') {
      const { error: actErr } = await adminClient.from('activity_logs').insert({
        actor_id: caller.id,
        action: `auth_admin_${body.action}`,
        resource_type: 'auth_user',
        resource_id: body.targetUserId,
        summary: `Privileged auth ban update (${duration})`,
        metadata: { target_user_id: body.targetUserId, ban_duration: duration },
      })
      if (actErr) {
        console.error('Failed to record activity_logs for admin-auth:', actErr)
      }
    }

    return jsonResponse({ ok: true }, 200, corsHeaders)
  } catch (err) {
    console.error('admin-auth edge function failure:', err)
    return jsonResponse({ error: 'Administrative operation failed.' }, 500, corsHeaders)
  }
})
