import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const MIGRATION_013 = readFileSync(
  new URL('../supabase/migrations/013_suspension_enforcement.sql', import.meta.url),
  'utf8'
)
const MIGRATION_014 = readFileSync(
  new URL('../supabase/migrations/014_owner_governance_audit_storage_comments.sql', import.meta.url),
  'utf8'
)
const MIGRATION_016 = readFileSync(
  new URL('../supabase/migrations/016_fix_comments_rls_recursion.sql', import.meta.url),
  'utf8'
)

type ResourceType = 'presentation' | 'song' | 'template' | 'quote' | 'collection' | 'workspace'

interface CommentRecord {
  id: string
  resource_type: ResourceType
  resource_id: string
  author_id: string
  body: string
  parent_comment_id: string | null
  is_resolved?: boolean
}

interface CommentsRlsWorld {
  callerId: string | null
  suspendedUsers: Set<string>
  moderators: Set<string>
  songs: Record<string, { created_by: string; is_public: boolean; moderation_status: string; workspace_id?: string | null }>
  templates: Record<string, { creator_id: string; is_public: boolean; moderation_status: string }>
  quotes: Record<string, { created_by: string; is_public: boolean }>
  presentations: Record<string, { accessibleBy: Set<string> }>
  workspaces: Record<string, { members: Set<string> }>
  collections: Record<string, { created_by: string; is_public: boolean; workspace_id?: string | null }>
  comments: CommentRecord[]
}

function canAccessTargetResource(world: CommentsRlsWorld, uid: string, type: ResourceType, resourceId: string): boolean {
  if (type === 'song') {
    const s = world.songs[resourceId]
    if (!s) return false
    return (
      s.created_by === uid ||
      (s.is_public && s.moderation_status === 'published') ||
      Boolean(s.workspace_id && world.workspaces[s.workspace_id]?.members.has(uid))
    )
  }
  if (type === 'template') {
    const t = world.templates[resourceId]
    if (!t) return false
    return t.creator_id === uid || (t.is_public && t.moderation_status === 'published')
  }
  if (type === 'quote') {
    const q = world.quotes[resourceId]
    if (!q) return false
    return q.is_public || q.created_by === uid
  }
  if (type === 'presentation') {
    return Boolean(world.presentations[resourceId]?.accessibleBy.has(uid))
  }
  if (type === 'workspace') {
    return Boolean(world.workspaces[resourceId]?.members.has(uid))
  }
  if (type === 'collection') {
    const c = world.collections[resourceId]
    if (!c) return false
    return (
      c.is_public ||
      c.created_by === uid ||
      Boolean(c.workspace_id && world.workspaces[c.workspace_id]?.members.has(uid))
    )
  }
  return false
}

/**
 * Policy logic model (NOT a live PostgreSQL integration test):
 * Models Migrations 013 (UPDATE), 014 (SELECT, DELETE, immutability), and 016 (is_valid_parent_comment + INSERT)
 * while enforcing that no policy queries `public.comments` directly without SECURITY DEFINER.
 */
function commentsPolicyModel(world: CommentsRlsWorld) {
  const isSuspended = (uid: string | null) => Boolean(uid && world.suspendedUsers.has(uid))
  const isModerator = (uid: string | null) => Boolean(uid && !isSuspended(uid) && world.moderators.has(uid))

  // SECURITY DEFINER helper `is_valid_parent_comment` (016)
  const isValidParentComment = (
    parentId: string | null,
    resourceType: ResourceType,
    resourceId: string
  ): boolean => {
    if (!world.callerId || !parentId || !resourceType || !resourceId) return false
    if (isSuspended(world.callerId)) return false
    if (!canAccessTargetResource(world, world.callerId, resourceType, resourceId)) return false
    return world.comments.some(
      (p) => p.id === parentId && p.resource_type === resourceType && p.resource_id === resourceId
    )
  }

  const selectVisible = (): CommentRecord[] => {
    if (!world.callerId) return [] // revokes anon in 010 + policies TO authenticated
    const uid = world.callerId
    return world.comments.filter(
      (c) =>
        isModerator(uid) ||
        c.author_id === uid ||
        canAccessTargetResource(world, uid, c.resource_type, c.resource_id)
    )
  }

  const insertComment = (row: CommentRecord): { ok: boolean; reason?: string } => {
    if (!world.callerId) return { ok: false, reason: 'anon rejected' }
    const uid = world.callerId
    if (row.author_id !== uid) return { ok: false, reason: 'author mismatch' }
    if (isSuspended(uid)) return { ok: false, reason: 'suspended user blocked' }
    const trimmedLen = row.body.trim().length
    if (trimmedLen < 1 || trimmedLen > 2000) return { ok: false, reason: 'body length out of bounds' }
    if (row.parent_comment_id !== null && !isValidParentComment(row.parent_comment_id, row.resource_type, row.resource_id)) {
      return { ok: false, reason: 'invalid or cross-resource parent_comment_id' }
    }
    if (!canAccessTargetResource(world, uid, row.resource_type, row.resource_id)) {
      return { ok: false, reason: 'target resource unauthorized' }
    }
    world.comments.push(structuredClone(row))
    return { ok: true }
  }

  const updateComment = (commentId: string, patch: { body?: string; is_resolved?: boolean }): { ok: boolean; reason?: string } => {
    if (!world.callerId) return { ok: false, reason: 'anon rejected' }
    const uid = world.callerId
    const existing = world.comments.find((c) => c.id === commentId)
    if (!existing) return { ok: false, reason: 'not found' }
    if (!(isModerator(uid) || (existing.author_id === uid && !isSuspended(uid)))) {
      return { ok: false, reason: 'unauthorized or suspended' }
    }
    if (patch.body !== undefined) {
      const len = patch.body.trim().length
      if (len < 1 || len > 2000) return { ok: false, reason: 'invalid body length' }
      existing.body = patch.body
    }
    if (patch.is_resolved !== undefined) existing.is_resolved = patch.is_resolved
    return { ok: true }
  }

  const deleteComment = (commentId: string): { ok: boolean; reason?: string } => {
    if (!world.callerId) return { ok: false, reason: 'anon rejected' }
    const uid = world.callerId
    const idx = world.comments.findIndex((c) => c.id === commentId)
    if (idx === -1) return { ok: false, reason: 'not found' }
    const existing = world.comments[idx]
    if (!(isModerator(uid) || (existing.author_id === uid && !isSuspended(uid)))) {
      return { ok: false, reason: 'unauthorized or suspended delete blocked' }
    }
    world.comments.splice(idx, 1)
    return { ok: true }
  }

  return { isValidParentComment, selectVisible, insertComment, updateComment, deleteComment }
}

test('Static SQL check: Migration 016 eliminates recursive public.comments RLS queries and secures is_valid_parent_comment', () => {
  assert.match(MIGRATION_016, /^[\s\S]*?\bBEGIN;/m)
  assert.match(MIGRATION_016, /\bCOMMIT;\s*$/)
  assert.match(MIGRATION_016, /CREATE OR REPLACE FUNCTION public\.is_valid_parent_comment\(/)
  assert.match(MIGRATION_016, /SECURITY DEFINER/)
  assert.match(MIGRATION_016, /SET search_path = public, pg_temp/)
  assert.match(MIGRATION_016, /RETURNS BOOLEAN/)

  // Strictly scoped permissions: authenticated only (not PUBLIC or anon)
  assert.match(MIGRATION_016, /REVOKE ALL ON FUNCTION public\.is_valid_parent_comment\(UUID, TEXT, UUID\) FROM PUBLIC;/)
  assert.match(MIGRATION_016, /REVOKE ALL ON FUNCTION public\.is_valid_parent_comment\(UUID, TEXT, UUID\) FROM anon;/)
  assert.match(MIGRATION_016, /GRANT EXECUTE ON FUNCTION public\.is_valid_parent_comment\(UUID, TEXT, UUID\) TO authenticated;/)

  // Strip comments and inspect the effective policies on SELECT, INSERT, UPDATE, DELETE
  const noComments016 = MIGRATION_016.replace(/--.*$/gm, '')
  const insertPolicyMatch = noComments016.match(
    /CREATE POLICY "Authenticated users post comments" ON public\.comments[\s\S]*?;/
  )
  assert.ok(insertPolicyMatch, 'INSERT policy must be recreated in Migration 016')
  assert.doesNotMatch(
    insertPolicyMatch[0],
    /FROM\s+public\.comments\b/i,
    'INSERT policy must NOT directly query public.comments'
  )
  assert.match(
    insertPolicyMatch[0],
    /public\.is_valid_parent_comment\(parent_comment_id,\s*resource_type,\s*resource_id\)/
  )

  // Confirm 014 SELECT and DELETE policies + 013 UPDATE policy do not query public.comments directly
  const select014 = MIGRATION_014.match(/CREATE POLICY "View comments on accessible resources" ON public\.comments[\s\S]*?;/)
  const delete014 = MIGRATION_014.match(/CREATE POLICY "Authors or moderators delete comments" ON public\.comments[\s\S]*?;/)
  const update013 = MIGRATION_013.match(/CREATE POLICY "Authors edit or resolve own comments" ON public\.comments[\s\S]*?;/)
  assert.ok(select014 && delete014 && update013)
  assert.doesNotMatch(select014[0], /FROM\s+public\.comments\b/i)
  assert.doesNotMatch(delete014[0], /FROM\s+public\.comments\b/i)
  assert.doesNotMatch(update013[0], /FROM\s+public\.comments\b/i)

  // Confirm prior migrations 013/014 were not edited by checking original 014 recursion line stays untouched
  assert.match(MIGRATION_014, /SELECT 1 FROM public\.comments p/)
})

test('RLS policy model (non-PG runtime): top-level comment, same-resource reply, cross-resource rejection, auth/suspension & moderator delete', () => {
  const world: CommentsRlsWorld = {
    callerId: 'user-a',
    suspendedUsers: new Set(['user-suspended']),
    moderators: new Set(['mod-1']),
    songs: {
      'song-pub': { created_by: 'user-a', is_public: true, moderation_status: 'published' },
      'song-priv': { created_by: 'user-a', is_public: false, moderation_status: 'unpublished' },
    },
    templates: {},
    quotes: {},
    presentations: {
      'pres-1': { accessibleBy: new Set(['user-a', 'user-b']) },
    },
    workspaces: {
      'ws-private': { members: new Set(['user-a']) },
    },
    collections: {},
    comments: [],
  }

  // 1. Top-level authenticated comment on public song succeeds
  const topRes = commentsPolicyModel(world).insertComment({
    id: 'c-1',
    resource_type: 'song',
    resource_id: 'song-pub',
    author_id: 'user-a',
    body: 'Great worship arrangement!',
    parent_comment_id: null,
  })
  assert.equal(topRes.ok, true)

  // 2. Valid reply on the same resource by another authorized user succeeds
  world.callerId = 'user-b'
  const replyRes = commentsPolicyModel(world).insertComment({
    id: 'c-2',
    resource_type: 'song',
    resource_id: 'song-pub',
    author_id: 'user-b',
    body: 'Amen, especially in key of G.',
    parent_comment_id: 'c-1',
  })
  assert.equal(replyRes.ok, true)

  // 3. Reject parent comment belonging to a different resource (cross-resource reply attack)
  const crossResourceReply = commentsPolicyModel(world).insertComment({
    id: 'c-cross',
    resource_type: 'presentation',
    resource_id: 'pres-1',
    author_id: 'user-b',
    body: 'Cross-resource injection attempt',
    parent_comment_id: 'c-1', // belongs to song-pub, not pres-1!
  })
  assert.equal(crossResourceReply.ok, false)

  // 4. Unauthorized user rejected from private workspace / unpublished song & direct RPC probing
  world.callerId = 'user-a'
  assert.equal(
    commentsPolicyModel(world).insertComment({
      id: 'c-priv-ws',
      resource_type: 'workspace',
      resource_id: 'ws-private',
      author_id: 'user-a',
      body: 'Private team note',
      parent_comment_id: null,
    }).ok,
    true
  )

  world.callerId = 'user-b'
  assert.equal(
    commentsPolicyModel(world).insertComment({
      id: 'c-unauth-ws',
      resource_type: 'workspace',
      resource_id: 'ws-private',
      author_id: 'user-b',
      body: 'Should not post',
      parent_comment_id: null,
    }).ok,
    false
  )
  // Direct RPC enumeration against inaccessible workspace comment must return false!
  assert.equal(commentsPolicyModel(world).isValidParentComment('c-priv-ws', 'workspace', 'ws-private'), false)
  // Visibility check: user-b sees song-pub comments, NOT ws-private comments
  const visibleToB = commentsPolicyModel(world).selectVisible().map((c) => c.id)
  assert.deepEqual(visibleToB, ['c-1', 'c-2'])

  // 5. Guest (unauthenticated) and suspended users blocked
  world.callerId = null
  assert.equal(commentsPolicyModel(world).selectVisible().length, 0)
  assert.equal(
    commentsPolicyModel(world).insertComment({
      id: 'c-guest',
      resource_type: 'song',
      resource_id: 'song-pub',
      author_id: 'anon',
      body: 'Guest post',
      parent_comment_id: null,
    }).ok,
    false
  )

  world.callerId = 'user-suspended'
  assert.equal(
    commentsPolicyModel(world).insertComment({
      id: 'c-susp',
      resource_type: 'song',
      resource_id: 'song-pub',
      author_id: 'user-suspended',
      body: 'Suspended post',
      parent_comment_id: null,
    }).ok,
    false
  )

  // 6. Regular user cannot delete someone else's comment; moderator CAN delete
  world.callerId = 'user-b'
  assert.equal(commentsPolicyModel(world).deleteComment('c-1').ok, false)

  world.callerId = 'mod-1'
  assert.equal(commentsPolicyModel(world).updateComment('c-1', { is_resolved: true }).ok, true)
  assert.equal(commentsPolicyModel(world).deleteComment('c-2').ok, true)
})
