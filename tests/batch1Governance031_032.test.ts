import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'

import {
  ADMIN_CAPACITY_MAX,
  ADMIN_CAPACITY_MIN,
  PLATFORM_PERMISSION_MATRIX,
  SUPERADMIN_CAPACITY_MAX,
  SUPERADMIN_CAPACITY_MIN,
  canManageCapacities,
  canReviewDeletionRequests,
} from '../src/lib/permissionMatrix.ts'
import { validateCapacityAdjustment } from '../src/lib/governanceCleanupAudit.ts'
import { resolveContactPageConfig } from '../src/lib/platformUiSettings.ts'
import { getTemplatePermissions } from '../src/lib/templateDuplicates.ts'
import { validateDeletionRequestReason } from '../src/services/deletionRequestsStore.ts'
import type { Template } from '../src/types/database.ts'

const root = process.cwd()

function makeTpl(patch: Partial<Template> = {}): Template {
  return {
    id: patch.id ?? '11111111-1111-4111-8111-111111111111',
    title: patch.title ?? 'Template',
    description: patch.description ?? 'Template desc',
    category: patch.category ?? 'Sunday Worship',
    template_type: patch.template_type ?? 'presentation',
    slide_count: patch.slide_count ?? 4,
    preview_url: patch.preview_url ?? '',
    payload: patch.payload ?? {},
    is_featured: patch.is_featured ?? false,
    is_platform_approved: patch.is_platform_approved ?? false,
    is_public: patch.is_public ?? true,
    creator_id: patch.creator_id !== undefined ? patch.creator_id : 'user-a',
    use_count: patch.use_count ?? 0,
    tags: patch.tags ?? [],
    created_at: patch.created_at ?? '2026-01-01T00:00:00Z',
    updated_at: patch.updated_at ?? '2026-01-01T00:00:00Z',
  }
}

test('Batch 1 (031): Repaired Migration 031 resolves admin platform_settings conflict, validates edit targets & duplicates, and protects default ministries', () => {
  const sql031 = readFileSync(
    path.join(root, 'supabase/migrations/031_ministry_suggestions_and_custom_sections.sql'),
    'utf8'
  )

  assert.match(sql031, /BEGIN;[\s\S]*COMMIT;/)
  assert.match(sql031, /validate_song_section_presets_config\(/)
  assert.match(sql031, /platform_settings_admin_rpc/)
  assert.match(sql031, /ministry_suggestions_edit_target_check/)
  assert.match(sql031, /trg_audit_ministry_suggestions/)
  assert.match(sql031, /IF NOT v_found THEN\s+RAISE EXCEPTION/)
  assert.match(sql031, /already exists in the directory/)
  assert.match(sql031, /protect_default_ministries_row/)
  assert.match(sql031, /Workspace admins delete non-default ministries/)
  assert.match(sql031, /get_public_platform_ministries\(\)/)
  assert.match(sql031, /get_public_song_section_presets\(\)/)
  assert.match(sql031, /OWNER TO postgres/)
})

test('Batch 1 (032): Forward-only Migration 032 enforces Superadmin (1-10) & Admin (1-20) bounds, fixes 23505 slot swap, compacts slots, and locks deletion review to Owner/Superadmins', () => {
  const sql032 = readFileSync(
    path.join(root, 'supabase/migrations/032_governance_capacities_swap_and_deletion_review.sql'),
    'utf8'
  )

  assert.match(sql032, /BEGIN;[\s\S]*COMMIT;/)
  assert.match(sql032, /CHECK \(slot_number BETWEEN 1 AND 10\)/)
  assert.match(sql032, /owner_set_superadmin_capacity/)
  assert.match(sql032, /p_next_capacity < 1 OR p_next_capacity > 10/)
  assert.match(sql032, /owner_set_admin_capacity/)
  assert.match(sql032, /p_next_capacity < 1 OR p_next_capacity > 20/)
  assert.match(sql032, /get_platform_role_capacities\(\)/)
  assert.match(sql032, /p_action = 'compact'/)
  assert.match(sql032, /vacate_compact/)
  // Temporary NULL reset avoids superadmin_slots_user_id_key 23505 crash on swap
  assert.match(sql032, /SET user_id = NULL[\s\S]*WHERE slot_number IN \(p_slot_number, v_swap_slot\)/)
  // Closes direct user_roles bypass so Admin capacity cannot be bypassed via REST
  assert.match(sql032, /DROP POLICY IF EXISTS "Only owner inserts roles directly" ON public\.user_roles/)
  // Slot rank parity & Admin permanent deletion closures
  assert.match(sql032, /v_caller_slot >= v_target_slot/)
  assert.match(sql032, /can_delete_template_by_actor\(\s*p_template_id UUID,\s*p_actor_id UUID DEFAULT auth\.uid\(\)\s*\)/)
  assert.match(sql032, /p_actor_id <> auth\.uid\(\)/)
  assert.match(sql032, /CREATE TABLE IF NOT EXISTS public\.deletion_requests/)
  assert.match(sql032, /idx_deletion_requests_pending_unique/)
  assert.match(sql032, /trg_audit_deletion_requests/)
  assert.match(sql032, /submit_deletion_request\(/)
  assert.match(sql032, /review_deletion_request\(/)
  assert.match(sql032, /cancel_deletion_request\(/)
  // Only Owner/Superadmins (is_super_admin) may approve/execute review_deletion_request
  assert.match(sql032, /IF v_uid IS NULL OR NOT public\.is_super_admin\(v_uid\) THEN\s+RAISE EXCEPTION 'Only the permanent Owner or an authorized Superadmin may review or execute permanent deletions\.'/)
  // Song version deletion cleanup honors 030 song_delete_cleanup lock
  assert.match(sql032, /song_delete_cleanup/)
  // Storage policy supports branding, hero, contact, seats
  assert.match(sql032, /\^\(hero\|branding\|contact\|seats\)/)
})

test('Batch 1: Role hierarchy, capacity bounds (1-10 Superadmin, 1-20 Admin), zero-active support & deletion-review helpers agree between DB & UI', () => {
  assert.equal(SUPERADMIN_CAPACITY_MIN, 1)
  assert.equal(SUPERADMIN_CAPACITY_MAX, 10)
  assert.equal(ADMIN_CAPACITY_MIN, 1)
  assert.equal(ADMIN_CAPACITY_MAX, 20)

  // Works cleanly with ZERO active Superadmins & ZERO active Admins
  assert.equal(
    validateCapacityAdjustment({
      nextCapacity: 1,
      occupiedCount: 0,
      highestOccupiedIndex: 0,
      minAllowed: SUPERADMIN_CAPACITY_MIN,
      maxAllowed: SUPERADMIN_CAPACITY_MAX,
      label: 'Superadmin',
    }).ok,
    true
  )
  assert.equal(
    validateCapacityAdjustment({
      nextCapacity: 11,
      occupiedCount: 0,
      minAllowed: SUPERADMIN_CAPACITY_MIN,
      maxAllowed: SUPERADMIN_CAPACITY_MAX,
      label: 'Superadmin',
    }).ok,
    false
  )
  assert.equal(
    validateCapacityAdjustment({
      nextCapacity: 20,
      occupiedCount: 0,
      minAllowed: ADMIN_CAPACITY_MIN,
      maxAllowed: ADMIN_CAPACITY_MAX,
      label: 'Admin',
    }).ok,
    true
  )
  assert.equal(
    validateCapacityAdjustment({
      nextCapacity: 21,
      occupiedCount: 0,
      minAllowed: ADMIN_CAPACITY_MIN,
      maxAllowed: ADMIN_CAPACITY_MAX,
      label: 'Admin',
    }).ok,
    false
  )
  assert.equal(
    validateCapacityAdjustment({
      nextCapacity: 0,
      occupiedCount: 0,
      minAllowed: ADMIN_CAPACITY_MIN,
      maxAllowed: ADMIN_CAPACITY_MAX,
      label: 'Admin',
    }).ok,
    false
  )

  const clampedContact = resolveContactPageConfig({ superadminCapacity: 99, adminCapacity: 0 })
  assert.equal(clampedContact.superadminCapacity, 10)
  assert.equal(clampedContact.adminCapacity, 1)

  // Deletion approval & capacity governance gating
  assert.equal(canReviewDeletionRequests({ isPlatformOwner: true }), true)
  assert.equal(canReviewDeletionRequests({ isSuperAdmin: true }), true)
  assert.equal(canReviewDeletionRequests({ isSuperAdmin: true, isSuspended: true }), false)
  assert.equal(canReviewDeletionRequests({}), false)

  assert.equal(canManageCapacities({ isPlatformOwner: true }), true)
  assert.equal(canManageCapacities({ isPlatformOwner: true, isSuspended: true }), false)
  assert.equal(canManageCapacities({}), false)

  assert.equal(validateDeletionRequestReason('bad').ok, false)
  assert.equal(validateDeletionRequestReason('Duplicate entry confirmed').ok, true)

  // Template governance: Ordinary Admin blocked from permanent deletion of public/community items; slot rank enforced
  const publicCommunityTpl = makeTpl({ creator_id: 'other-user', is_public: true, is_platform_approved: false })
  const ownPrivateTpl = makeTpl({ creator_id: 'admin-user', is_public: false, is_platform_approved: false })
  const higherSuperTpl = makeTpl({ creator_id: 'super-1', is_public: true, is_platform_approved: true })

  assert.equal(
    getTemplatePermissions(publicCommunityTpl, {
      userId: 'admin-user',
      ownerUserId: 'owner-1',
      isPlatformAdmin: true,
    }).canDelete,
    false
  )
  assert.equal(
    getTemplatePermissions(ownPrivateTpl, {
      userId: 'admin-user',
      ownerUserId: 'owner-1',
      isPlatformAdmin: true,
    }).canDelete,
    true
  )
  assert.equal(
    getTemplatePermissions(higherSuperTpl, {
      userId: 'super-3',
      ownerUserId: 'owner-1',
      isSuperAdmin: true,
      callerSuperadminSlot: 3,
      creatorSuperadminSlot: 1,
    }).canDelete,
    false
  )
  assert.equal(
    getTemplatePermissions(higherSuperTpl, {
      userId: 'super-1',
      ownerUserId: 'owner-1',
      isSuperAdmin: true,
      callerSuperadminSlot: 1,
      creatorSuperadminSlot: 3,
    }).canDelete,
    true
  )

  // Permission matrix covers all major modules
  assert.ok(PLATFORM_PERMISSION_MATRIX.length >= 15)
  const adminStoreSrc = readFileSync(path.join(root, 'src/services/adminStore.ts'), 'utf8')
  assert.match(adminStoreSrc, /storagePrefix = folder === 'hero' \? 'hero' : `branding\/\$\{folder\}`/)
  assert.match(adminStoreSrc, /ownerSetAdminCapacity/)
  assert.match(adminStoreSrc, /ownerCompactSuperadminSlots/)
})
