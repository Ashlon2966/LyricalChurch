import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const MIGRATION_014 = readFileSync(
  new URL('../supabase/migrations/014_owner_governance_audit_storage_comments.sql', import.meta.url),
  'utf8'
)
const MIGRATION_015 = readFileSync(
  new URL('../supabase/migrations/015_fix_platform_audit_trigger_actor_id.sql', import.meta.url),
  'utf8'
)

const STRIPPED_KEYS = new Set([
  'email',
  'owner_auth_email',
  'password',
  'password_hash',
  'token',
  'access_token',
  'refresh_token',
  'secret',
  'service_role_key',
  'jwt',
  'phone_number',
  'phone_country_code',
  'contact_email',
  'invited_email',
  'suspended_by',
  'notification_prefs',
  'linkedin_url',
  'website_url',
  'instagram_url',
  'youtube_url',
  'other_links',
  'signed_url',
  'signedUrl',
])

const BIBLE_PRIVATE_TABLES = new Set([
  'bible_notes',
  'bible_journal_entries',
  'bible_bookmarks',
  'bible_highlights',
  'bible_verse_collections',
  'bible_verse_collection_items',
  'journal_categories',
])

function sanitizeAuditPayloadModel(payload: Record<string, unknown> | null, tableName: string): Record<string, unknown> {
  if (!payload) return {}
  const cleaned: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(payload)) {
    if (!STRIPPED_KEYS.has(k)) cleaned[k] = v
  }
  if (BIBLE_PRIVATE_TABLES.has(tableName)) {
    for (const k of ['body', 'note_text', 'note', 'title', 'description', 'label', 'tags']) {
      delete cleaned[k]
    }
  }
  if ('snapshot' in cleaned) {
    delete cleaned.snapshot
    cleaned.snapshot_redacted = true
  }
  for (const [col, outKey] of [
    ['payload', 'payload_bytes'],
    ['content', 'content_bytes'],
    ['chord_pro_text', 'chord_pro_bytes'],
  ] as const) {
    if (col in cleaned && typeof cleaned[col] === 'string' && (cleaned[col] as string).length > 2048) {
      const len = Buffer.byteLength(cleaned[col] as string, 'utf8')
      delete cleaned[col]
      cleaned[outKey] = len
    }
  }
  return cleaned
}

function extractEntityId(snap: Record<string, unknown>): string {
  for (const key of ['id', 'song_id', 'template_id', 'collection_id', 'key', 'slot_number', 'user_id']) {
    const v = snap[key]
    if (v !== undefined && v !== null) return String(v)
  }
  return ''
}

interface TriggerRunInput {
  tgOp: 'INSERT' | 'UPDATE' | 'DELETE'
  tgTableName: string
  oldRow?: Record<string, unknown>
  newRow?: Record<string, unknown>
  authUid: string | null
  /** Outer connection user (`session_user` in PostgreSQL, e.g. 'authenticator' or 'postgres'). */
  sessionUser?: string
  /** Effective trigger `current_user` (always function owner 'postgres' inside SECURITY DEFINER). */
  functionOwner?: string
  jwtClaimRole?: string
  jwtClaimsJson?: string
  resolveActorType?: (actorId: string | null) => string
}

function resolveJwtRoleSafely(claimRole?: string, claimsJson?: string): string {
  if (typeof claimRole === 'string' && claimRole.length > 0) return claimRole
  if (typeof claimsJson === 'string' && claimsJson.length > 0) {
    try {
      const parsed = JSON.parse(claimsJson) as unknown
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const r = (parsed as { role?: unknown }).role
        if (typeof r === 'string' && r.length > 0) return r
      }
    } catch {
      return ''
    }
  }
  return ''
}

/**
 * Trigger-logic model (NOT a PostgreSQL runtime integration test):
 * Mirrors Migration 015 `public.trg_capture_platform_audit()` faithfully, modeling
 * SECURITY DEFINER `current_user` = 'postgres' separately from `session_user`,
 * safe JWT claim extraction, and unassigned NEW/OLD record guards.
 */
function runAuditTrigger015Model(input: TriggerRunInput) {
  const newProxy = () => {
    if (input.tgOp === 'DELETE' || !input.newRow) {
      throw new Error('record "new" is not assigned yet')
    }
    return structuredClone(input.newRow)
  }
  const oldProxy = () => {
    if (input.tgOp === 'INSERT' || !input.oldRow) {
      throw new Error('record "old" is not assigned yet')
    }
    return structuredClone(input.oldRow)
  }

  let vActorId: string | null = input.authUid
  let vActorType: string | null = null
  let vGuestId = ''
  let vEntityId = ''
  let vAction = ''
  let vSource = 'db_trigger'
  let vBefore: Record<string, unknown> = {}
  let vAfter: Record<string, unknown> = {}
  // Simulate PostgreSQL SECURITY DEFINER switching current_user to function owner while preserving session_user
  const currentUser = input.functionOwner ?? 'postgres'
  const sessionUser = input.sessionUser ?? 'authenticator'
  void currentUser

  if (input.tgOp === 'INSERT') {
    const rawNew = newProxy()
    vAfter = sanitizeAuditPayloadModel(rawNew, input.tgTableName)
    vEntityId = extractEntityId(vAfter)
    vAction = `${input.tgTableName}_created`

    if (input.tgTableName === 'profiles' && vActorId === null && typeof rawNew.id === 'string' && rawNew.id) {
      vActorId = rawNew.id
      vActorType = 'user'
      vSource = 'user_registration'
    } else if (input.tgTableName === 'song_edit_suggestions' && rawNew.submitter_type === 'guest') {
      vActorType = 'guest'
      vGuestId = typeof rawNew.guest_identifier === 'string' ? rawNew.guest_identifier : 'guest'
      vActorId = null
      vSource = 'guest_submission'
    } else if (
      input.tgTableName === 'activity_logs' &&
      vActorId === null &&
      typeof rawNew.actor_id === 'string' &&
      rawNew.actor_id.length > 0
    ) {
      const vJwtRole = resolveJwtRoleSafely(input.jwtClaimRole, input.jwtClaimsJson)
      if (
        vJwtRole === 'service_role' ||
        ((sessionUser === 'postgres' || sessionUser === 'supabase_admin') && vJwtRole === '')
      ) {
        vActorId = String(rawNew.actor_id)
        vSource = 'service_role_action'
      }
    }
  } else if (input.tgOp === 'UPDATE') {
    const rawOld = oldProxy()
    const rawNew = newProxy()
    vBefore = sanitizeAuditPayloadModel(rawOld, input.tgTableName)
    vAfter = sanitizeAuditPayloadModel(rawNew, input.tgTableName)
    if (JSON.stringify(vBefore) === JSON.stringify(vAfter)) {
      return { inserted: false as const, entry: null }
    }
    vEntityId = extractEntityId(vAfter)
    vAction = `${input.tgTableName}_updated`
  } else {
    const rawOld = oldProxy()
    vBefore = sanitizeAuditPayloadModel(rawOld, input.tgTableName)
    vEntityId = extractEntityId(vBefore)
    vAction = `${input.tgTableName}_deleted`

    if (
      input.tgTableName === 'song_edit_suggestions' &&
      rawOld.submitter_type === 'guest' &&
      vActorId === null
    ) {
      vActorType = 'guest'
      vGuestId = typeof rawOld.guest_identifier === 'string' ? rawOld.guest_identifier : 'guest'
      vSource = 'guest_submission'
    }
  }

  if (vActorType === null) {
    vActorType = input.resolveActorType
      ? input.resolveActorType(vActorId)
      : vActorId === null
        ? 'system'
        : 'user'
  }

  return {
    inserted: true as const,
    entry: {
      actor_id: vActorId,
      guest_identifier: vGuestId,
      actor_type: vActorType,
      action: vAction,
      entity_table: input.tgTableName,
      entity_id: vEntityId,
      before_data: vBefore,
      after_data: vAfter,
      source_context: vSource,
      status: 'success',
    },
  }
}

test('Static SQL check: Migration 015 removes direct NEW/OLD field refs, uses session_user + safe JWT claims, and preserves invariants', () => {
  assert.match(MIGRATION_015, /^[\s\S]*?\bBEGIN;/m)
  assert.match(MIGRATION_015, /\bCOMMIT;\s*$/)
  assert.match(MIGRATION_015, /CREATE OR REPLACE FUNCTION public\.trg_capture_platform_audit\(\)/)
  assert.match(MIGRATION_015, /SECURITY DEFINER/)
  assert.match(MIGRATION_015, /SET search_path = public, pg_temp/)

  // Extract SQL body excluding SQL line comments so prose comments don't trigger regex
  const sqlNoComments = MIGRATION_015.replace(/--.*$/gm, '')
  assert.equal(/\bNEW\.[a-zA-Z_]/i.test(sqlNoComments), false, 'Found unsafe direct NEW.<col> reference in 015')
  assert.equal(/\bOLD\.[a-zA-Z_]/i.test(sqlNoComments), false, 'Found unsafe direct OLD.<col> reference in 015')
  assert.equal(/\bcurrent_user\b/i.test(sqlNoComments), false, 'Must not rely on SECURITY DEFINER current_user')
  assert.match(sqlNoComments, /session_user\s+IN\s*\('postgres',\s*'supabase_admin'\)/)
  assert.match(sqlNoComments, /request\.jwt\.claim\.role/)
  assert.match(sqlNoComments, /request\.jwt\.claims/)
  assert.match(sqlNoComments, /EXCEPTION\s+WHEN\s+OTHERS/i)

  assert.match(sqlNoComments, /to_jsonb\(NEW\)/)
  assert.match(sqlNoComments, /to_jsonb\(OLD\)/)
  assert.match(sqlNoComments, /public\.sanitize_audit_payload/)
  assert.match(sqlNoComments, /public\.resolve_audit_actor_type/)
  assert.match(sqlNoComments, /IF v_before = v_after THEN\s+RETURN NEW;\s+END IF;/)

  // Ensure Migration 015 does not drop/alter triggers, RLS policies, tables, or columns
  assert.doesNotMatch(sqlNoComments, /\b(DROP|CREATE)\s+TRIGGER\b/i)
  assert.doesNotMatch(sqlNoComments, /\b(DROP|CREATE|ALTER)\s+POLICY\b/i)
  assert.doesNotMatch(sqlNoComments, /\bALTER\s+TABLE\b/i)
  assert.doesNotMatch(MIGRATION_014, /to_jsonb\(NEW\)[\s\S]*v_raw_new/) // sanity: 014 untouched
})

test('Trigger-logic model: handles INSERT, UPDATE, and DELETE on presentations and other tables without actor_id', () => {
  for (const tbl of ['presentations', 'songs', 'bible_notes', 'comments', 'workspaces', 'service_plans']) {
    const ins = runAuditTrigger015Model({
      tgOp: 'INSERT',
      tgTableName: tbl,
      authUid: 'user-owner',
      newRow: { id: `${tbl}-1`, title: 'Worship Row', created_by: 'user-owner' },
      resolveActorType: () => 'owner',
    })
    assert.equal(ins.inserted, true)
    assert.equal(ins.entry?.action, `${tbl}_created`)
    assert.equal(ins.entry?.entity_id, `${tbl}-1`)
    assert.equal(ins.entry?.actor_id, 'user-owner')
    assert.equal(ins.entry?.actor_type, 'owner')
    assert.equal(ins.entry?.source_context, 'db_trigger')

    const upd = runAuditTrigger015Model({
      tgOp: 'UPDATE',
      tgTableName: tbl,
      authUid: 'editor-1',
      oldRow: { id: `${tbl}-1`, title: 'Old', is_private: false },
      newRow: { id: `${tbl}-1`, title: 'Updated', is_private: true },
      resolveActorType: () => 'creator',
    })
    assert.equal(upd.inserted, true)
    assert.equal(upd.entry?.action, `${tbl}_updated`)
    assert.equal(upd.entry?.actor_id, 'editor-1')
    assert.equal(upd.entry?.before_data.is_private, false)
    assert.equal(upd.entry?.after_data.is_private, true)
    if (tbl === 'bible_notes') {
      assert.equal('title' in (upd.entry?.after_data ?? {}), false)
    } else {
      assert.equal(upd.entry?.before_data.title, 'Old')
      assert.equal(upd.entry?.after_data.title, 'Updated')
    }

    const del = runAuditTrigger015Model({
      tgOp: 'DELETE',
      tgTableName: tbl,
      authUid: 'user-owner',
      oldRow: { id: `${tbl}-1`, title: 'Removed' },
    })
    assert.equal(del.inserted, true)
    assert.equal(del.entry?.action, `${tbl}_deleted`)
    assert.equal(del.entry?.before_data.id, `${tbl}-1`)
    assert.equal(del.entry?.before_data.title, tbl === 'bible_notes' ? undefined : 'Removed')
    assert.deepEqual(del.entry?.after_data, {})
  }
})

test('Trigger-logic model: preserves service-role (single/JSON JWT claims), SECURITY DEFINER isolation, guest moderation, and sanitization', () => {
  // 1a. activity_logs service_role INSERT attribution via individual claim (`session_user = authenticator`, `current_user = postgres`)
  const actClaimRole = runAuditTrigger015Model({
    tgOp: 'INSERT',
    tgTableName: 'activity_logs',
    authUid: null,
    sessionUser: 'authenticator',
    functionOwner: 'postgres',
    jwtClaimRole: 'service_role',
    newRow: { id: 'act-1', actor_id: 'admin-1', action: 'role_changed' },
    resolveActorType: (id) => (id === 'admin-1' ? 'superadmin' : 'system'),
  })
  assert.equal(actClaimRole.entry?.actor_id, 'admin-1')
  assert.equal(actClaimRole.entry?.actor_type, 'superadmin')
  assert.equal(actClaimRole.entry?.source_context, 'service_role_action')

  // 1b. activity_logs service_role INSERT attribution via JSON `request.jwt.claims`
  const actClaimsJson = runAuditTrigger015Model({
    tgOp: 'INSERT',
    tgTableName: 'activity_logs',
    authUid: null,
    sessionUser: 'authenticator',
    functionOwner: 'postgres',
    jwtClaimRole: '',
    jwtClaimsJson: JSON.stringify({ role: 'service_role' }),
    newRow: { id: 'act-1b', actor_id: 'owner-1', action: 'auth_ban' },
    resolveActorType: () => 'owner',
  })
  assert.equal(actClaimsJson.entry?.actor_id, 'owner-1')
  assert.equal(actClaimsJson.entry?.source_context, 'service_role_action')

  // 1c. Untrusted caller with SECURITY DEFINER functionOwner = 'postgres' MUST NOT inherit owner privilege!
  const actUntrusted = runAuditTrigger015Model({
    tgOp: 'INSERT',
    tgTableName: 'activity_logs',
    authUid: null,
    sessionUser: 'authenticator',
    functionOwner: 'postgres',
    jwtClaimRole: 'authenticated',
    newRow: { id: 'act-2', actor_id: 'admin-1', action: 'spoof' },
  })
  assert.equal(actUntrusted.entry?.actor_id, null)
  assert.equal(actUntrusted.entry?.actor_type, 'system')
  assert.equal(actUntrusted.entry?.source_context, 'db_trigger')

  // 1d. Malformed or missing optional JSON claims must never crash activity_logs or presentation writes
  const actMalformedJwt = runAuditTrigger015Model({
    tgOp: 'INSERT',
    tgTableName: 'activity_logs',
    authUid: null,
    sessionUser: 'authenticator',
    functionOwner: 'postgres',
    jwtClaimRole: '',
    jwtClaimsJson: '{broken-json',
    newRow: { id: 'act-3', actor_id: 'admin-1', action: 'malformed_jwt' },
  })
  assert.equal(actMalformedJwt.entry?.actor_id, null)
  assert.equal(actMalformedJwt.entry?.source_context, 'db_trigger')

  const presMalformedJwt = runAuditTrigger015Model({
    tgOp: 'INSERT',
    tgTableName: 'presentations',
    authUid: 'creator-1',
    sessionUser: 'authenticator',
    functionOwner: 'postgres',
    jwtClaimsJson: '{broken-json',
    newRow: { id: 'pres-safe', title: 'Worship Deck', created_by: 'creator-1' },
  })
  assert.equal(presMalformedJwt.inserted, true)
  assert.equal(presMalformedJwt.entry?.actor_id, 'creator-1')

  // 1e. Direct SQL Editor / DBA migration (`session_user = postgres`, no JWT role) keeps service_role_action attribution
  const actDba = runAuditTrigger015Model({
    tgOp: 'INSERT',
    tgTableName: 'activity_logs',
    authUid: null,
    sessionUser: 'postgres',
    functionOwner: 'postgres',
    jwtClaimRole: '',
    newRow: { id: 'act-4', actor_id: 'owner-1', action: 'bootstrap' },
    resolveActorType: () => 'owner',
  })
  assert.equal(actDba.entry?.actor_id, 'owner-1')
  assert.equal(actDba.entry?.source_context, 'service_role_action')

  // DELETE on activity_logs must not touch unassigned NEW
  const actDel = runAuditTrigger015Model({
    tgOp: 'DELETE',
    tgTableName: 'activity_logs',
    authUid: 'owner-1',
    oldRow: { id: 'act-1', actor_id: 'admin-1' },
  })
  assert.equal(actDel.entry?.action, 'activity_logs_deleted')

  // 2. profiles registration attribution (handle_new_user runs with auth.uid() = NULL)
  const reg = runAuditTrigger015Model({
    tgOp: 'INSERT',
    tgTableName: 'profiles',
    authUid: null,
    newRow: { id: 'new-user-1', email: 'private@example.com', display_name: 'Member' },
  })
  assert.equal(reg.entry?.actor_id, 'new-user-1')
  assert.equal(reg.entry?.actor_type, 'user')
  assert.equal(reg.entry?.source_context, 'user_registration')
  assert.equal('email' in (reg.entry?.after_data ?? {}), false)

  // 3. Guest song_edit_suggestions lifecycle: INSERT, null vs empty guest_identifier, system DELETE, moderator UPDATE & DELETE
  const guestIns = runAuditTrigger015Model({
    tgOp: 'INSERT',
    tgTableName: 'song_edit_suggestions',
    authUid: null,
    newRow: { id: 'sug-1', submitter_type: 'guest', guest_identifier: 'guest_abc', token: 'secret' },
  })
  assert.equal(guestIns.entry?.actor_id, null)
  assert.equal(guestIns.entry?.actor_type, 'guest')
  assert.equal(guestIns.entry?.guest_identifier, 'guest_abc')
  assert.equal(guestIns.entry?.source_context, 'guest_submission')
  assert.equal('token' in (guestIns.entry?.after_data ?? {}), false)

  const guestNullId = runAuditTrigger015Model({
    tgOp: 'INSERT',
    tgTableName: 'song_edit_suggestions',
    authUid: null,
    newRow: { id: 'sug-null', submitter_type: 'guest', guest_identifier: null },
  })
  assert.equal(guestNullId.entry?.guest_identifier, 'guest')

  const guestEmptyId = runAuditTrigger015Model({
    tgOp: 'INSERT',
    tgTableName: 'song_edit_suggestions',
    authUid: null,
    newRow: { id: 'sug-empty', submitter_type: 'guest', guest_identifier: '' },
  })
  assert.equal(guestEmptyId.entry?.guest_identifier, '')

  const authSugIns = runAuditTrigger015Model({
    tgOp: 'INSERT',
    tgTableName: 'song_edit_suggestions',
    authUid: 'member-1',
    newRow: { id: 'sug-2', submitter_type: 'user' },
  })
  assert.equal(authSugIns.entry?.actor_id, 'member-1')
  assert.equal(authSugIns.entry?.source_context, 'db_trigger')

  const guestSystemDel = runAuditTrigger015Model({
    tgOp: 'DELETE',
    tgTableName: 'song_edit_suggestions',
    authUid: null,
    oldRow: { id: 'sug-1', submitter_type: 'guest', guest_identifier: 'guest_abc' },
  })
  assert.equal(guestSystemDel.entry?.actor_type, 'guest')
  assert.equal(guestSystemDel.entry?.guest_identifier, 'guest_abc')
  assert.equal(guestSystemDel.entry?.source_context, 'guest_submission')

  const modUpdateGuest = runAuditTrigger015Model({
    tgOp: 'UPDATE',
    tgTableName: 'song_edit_suggestions',
    authUid: 'mod-1',
    oldRow: { id: 'sug-1', submitter_type: 'guest', guest_identifier: 'guest_abc', status: 'pending' },
    newRow: { id: 'sug-1', submitter_type: 'guest', guest_identifier: 'guest_abc', status: 'accepted' },
    resolveActorType: () => 'moderator',
  })
  assert.equal(modUpdateGuest.entry?.actor_id, 'mod-1')
  assert.equal(modUpdateGuest.entry?.actor_type, 'moderator')
  assert.equal(modUpdateGuest.entry?.source_context, 'db_trigger')

  const modDeleteGuest = runAuditTrigger015Model({
    tgOp: 'DELETE',
    tgTableName: 'song_edit_suggestions',
    authUid: 'mod-1',
    oldRow: { id: 'sug-1', submitter_type: 'guest', guest_identifier: 'guest_abc' },
    resolveActorType: () => 'moderator',
  })
  assert.equal(modDeleteGuest.entry?.actor_id, 'mod-1')
  assert.equal(modDeleteGuest.entry?.actor_type, 'moderator')
  assert.equal(modDeleteGuest.entry?.source_context, 'db_trigger')

  // 4. Unchanged-row UPDATE suppresses redundant audit log
  const unchanged = runAuditTrigger015Model({
    tgOp: 'UPDATE',
    tgTableName: 'bible_notes',
    authUid: 'member-1',
    oldRow: { id: 'note-1', note_text: 'Private v1', is_private: true },
    newRow: { id: 'note-1', note_text: 'Private v2', is_private: true }, // note_text stripped -> sanitized equal
  })
  assert.equal(unchanged.inserted, false)

  // 5. Large payload sanitization & composite entity_id fallback (song_id -> user_id)
  const favIns = runAuditTrigger015Model({
    tgOp: 'INSERT',
    tgTableName: 'song_favourites',
    authUid: 'member-2',
    newRow: { song_id: 'song-9', user_id: 'member-2' },
  })
  assert.equal(favIns.entry?.entity_id, 'song-9')
})
