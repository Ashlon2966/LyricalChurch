export type GovernanceActorRole = 'owner' | 'superadmin' | 'admin' | 'user'

export const SUPERADMIN_CAPACITY_MIN = 1
export const SUPERADMIN_CAPACITY_MAX = 10
export const ADMIN_CAPACITY_MIN = 1
export const ADMIN_CAPACITY_MAX = 20

export interface PermissionMatrixEntry {
  module: string
  action: string
  owner: string
  superadmin: string
  admin: string
  user: string
  dbEnforcement: string
}

/**
 * Complete authoritative Owner / Superadmin / Admin / User Permission Matrix
 * synchronized across PostgreSQL RLS, triggers, SECURITY DEFINER RPCs, Edge Functions, and UI.
 * System operates normally with 1 Owner + 0 active Superadmins + 0 active Admins.
 */
export const PLATFORM_PERMISSION_MATRIX: PermissionMatrixEntry[] = [
  {
    module: 'Role & Slot Governance',
    action: 'Configure Superadmin capacity (1–10), appoint/vacate/swap/compact slots',
    owner: 'Allowed (Full)',
    superadmin: 'Denied',
    admin: 'Denied',
    user: 'Denied',
    dbEnforcement: '014/024/032 superadmin_slots CHECK (1..10), owner_set_superadmin_capacity, owner_manage_superadmin_slot',
  },
  {
    module: 'Role & Slot Governance',
    action: 'Configure Admin capacity (1–20)',
    owner: 'Allowed (Full)',
    superadmin: 'Denied',
    admin: 'Denied',
    user: 'Denied',
    dbEnforcement: '032 owner_set_admin_capacity (1..20) & admin_set_user_role capacity enforcement',
  },
  {
    module: 'Role & Slot Governance',
    action: 'Assign/revoke Admin/Moderator/Creator roles on strictly lower rank',
    owner: 'Allowed (Full)',
    superadmin: 'Allowed (Strictly lower rank only)',
    admin: 'Denied',
    user: 'Denied',
    dbEnforcement: '032 admin_set_user_role + internal_user_authority_rank + user_roles RLS lock',
  },
  {
    module: 'Accounts & Auth Admin',
    action: 'Suspend/restore lower-rank users & Auth ban toggle',
    owner: 'Allowed (except self)',
    superadmin: 'Allowed (strictly lower rank)',
    admin: 'Allowed (ordinary users only)',
    user: 'Denied',
    dbEnforcement: '014 admin_set_account_status + admin-auth Edge Function',
  },
  {
    module: 'Accounts & Auth Admin',
    action: 'Permanently delete non-Owner Auth accounts (admin-auth)',
    owner: 'Allowed (Owner only)',
    superadmin: 'Denied',
    admin: 'Denied',
    user: 'Deferred (Self-delete)',
    dbEnforcement: 'supabase/functions/admin-auth/index.ts + platform_owner lock',
  },
  {
    module: 'Platform Branding & Audit',
    action: 'Upload platform branding (hero/contact/seats), edit homepage hero/copy & contact config, view platform_audit_logs',
    owner: 'Allowed (Audit logs Owner-only)',
    superadmin: 'Branding/Settings Allowed (Audit Owner-only)',
    admin: 'Denied',
    user: 'Denied',
    dbEnforcement: '014 platform_audit_logs RLS; 018/021/031/032 protect_platform_settings_write & storage.objects policies',
  },
  {
    module: 'Songs & Versions',
    action: 'Create songs & musical versions, set Personal default version, suggest edits',
    owner: 'Allowed',
    superadmin: 'Allowed',
    admin: 'Allowed',
    user: 'Allowed (own drafts/versions)',
    dbEnforcement: '002/029/030 songs & song_versions RLS',
  },
  {
    module: 'Songs & Versions',
    action: 'Promote Global Default Version, archive/restore songs, consolidate duplicates, suppress seeds',
    owner: 'Allowed (All)',
    superadmin: 'Allowed (Excluding Owner & >= slot)',
    admin: 'Archive foreign denied; Own/community review only',
    user: 'Own song default promotion only',
    dbEnforcement: '030 protect_song_governance, set_default_song_version, delete_song_safe, restore_archived_song_safe',
  },
  {
    module: 'Songs & Lyrics',
    action: 'Update global extensible custom song section presets',
    owner: 'Allowed',
    superadmin: 'Allowed',
    admin: 'Allowed (via RPC only)',
    user: 'Denied (local custom label on own song only)',
    dbEnforcement: '031 validate_song_section_presets_config & manage_song_section_presets + _internal_tx_locks',
  },
  {
    module: 'Permanent Deletion Review',
    action: 'Submit permanent deletion request (songs, versions, templates, presentations, ministries, prayers, quotes, testimonies)',
    owner: 'Allowed',
    superadmin: 'Allowed (within rank)',
    admin: 'Allowed (non-Owner / non-Superadmin content)',
    user: 'Own created content only',
    dbEnforcement: '032 deletion_requests & submit_deletion_request()',
  },
  {
    module: 'Permanent Deletion Review',
    action: 'Approve / Reject & Execute Permanent Deletion',
    owner: 'Allowed (All)',
    superadmin: 'Allowed (Excluding Owner & >= slot)',
    admin: 'DENIED (Must request review)',
    user: 'DENIED',
    dbEnforcement: '032 review_deletion_request() + 028/030/032 DELETE RLS locks',
  },
  {
    module: 'Presentations & Studio',
    action: 'Create/edit own drafts, submit for review, withdraw to draft, share & duplicate',
    owner: 'Allowed',
    superadmin: 'Allowed',
    admin: 'Allowed',
    user: 'Allowed (own/invited drafts)',
    dbEnforcement: '017/023/030 protect_presentation_publication_lifecycle & can_access_presentation',
  },
  {
    module: 'Presentations & Studio',
    action: 'Approve / Reject deck publication (under_review -> published/rejected)',
    owner: 'Allowed',
    superadmin: 'Allowed',
    admin: 'Allowed',
    user: 'Denied',
    dbEnforcement: '017 review_presentation_publication()',
  },
  {
    module: 'Templates & Master Slides',
    action: 'Approve/feature/moderate templates, edit/merge duplicates',
    owner: 'Allowed (All)',
    superadmin: 'Allowed (Excluding Owner & >= slot)',
    admin: 'Moderate/edit non-Owner/non-Superadmin only',
    user: 'Create/edit/delete own unapproved private draft only',
    dbEnforcement: '028/032 protect_template_ownership_and_moderation & can_delete_template_by_actor',
  },
  {
    module: 'Ministries & Workspaces',
    action: 'Manage own workspace ministries (non-default); cannot direct-edit/delete/archive platform ministries as regular user',
    owner: 'Full',
    superadmin: 'Platform & Suggestion Review',
    admin: 'Review/Apply Ministry Suggestions (031)',
    user: 'Submit/Track Ministry Suggestions only',
    dbEnforcement: '031 ministry_suggestions, review_ministry_suggestion, protect_default_ministries_row',
  },
  {
    module: 'Prayers, Testimonies & Quotes',
    action: 'Suggest prayers, submit testimonies (w/ explicit consent), add quotes; moderate submissions',
    owner: 'Full',
    superadmin: 'Full moderation + audio upload + permanent delete',
    admin: 'Moderate testimonies / edit quotes (no permanent delete of public rows)',
    user: 'Own private drafts & submissions only',
    dbEnforcement: '025 admin_moderate_testimony, public_prayers RLS; 032 christian_quotes & testimonies DELETE RLS',
  },
  {
    module: 'Private Journal & Bible Progress',
    action: 'Read/Write personal Bible notes, bookmarks, highlights, journal entries & optional opt-in progress',
    owner: 'Strictly Own Only',
    superadmin: 'Strictly Own Only',
    admin: 'Strictly Own Only',
    user: 'Strictly Own Only',
    dbEnforcement: '006/022/025 user_id = auth.uid() strict RLS (never visible to admins)',
  },
  {
    module: 'Content Reports',
    action: 'Submit reports; investigate & resolve content reports',
    owner: 'Review/Resolve',
    superadmin: 'Review/Resolve',
    admin: 'Review/Resolve (non-permanent-delete)',
    user: 'Submit reports & view own',
    dbEnforcement: '011/013 content_reports RLS & admin_resolve_content_report',
  },
]

export function canReviewDeletionRequests(actor: {
  isPlatformOwner?: boolean
  isSuperAdmin?: boolean
  isSuspended?: boolean
}): boolean {
  if (actor.isSuspended) return false
  return Boolean(actor.isPlatformOwner || actor.isSuperAdmin)
}

export function canManageCapacities(actor: {
  isPlatformOwner?: boolean
  isSuspended?: boolean
}): boolean {
  return Boolean(actor.isPlatformOwner && !actor.isSuspended)
}
