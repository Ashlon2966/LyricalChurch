import type { Template } from '../types/database.ts'
import { isStarterTemplateId, getSeedOverrideTargetId } from '../services/songStore.ts'

export type TemplateOriginKind = 'starter' | 'platform' | 'community' | 'mine'

export interface TemplatePermissionResult {
  canEditDirect: boolean
  canCustomizeCopy: boolean
  canDelete: boolean
  canApproveOrFeature: boolean
  originKind: TemplateOriginKind
  reasonIfLocked: string | null
}

export function classifyTemplateOrigin(
  tpl: Template,
  options: { userId?: string | null; ownerUserId?: string | null }
): TemplateOriginKind {
  if (isStarterTemplateId(tpl.id) || Boolean(getSeedOverrideTargetId(tpl))) {
    return 'starter'
  }
  if (options.userId && tpl.creator_id === options.userId) {
    return 'mine'
  }
  if (!tpl.creator_id || (options.ownerUserId && tpl.creator_id === options.ownerUserId) || tpl.is_platform_approved) {
    return 'platform'
  }
  return 'community'
}

export function getTemplatePermissions(
  tpl: Template,
  actor: {
    userId?: string | null
    ownerUserId?: string | null
    isPlatformOwner?: boolean
    isSuperAdmin?: boolean
    isPlatformAdmin?: boolean
    isSuspended?: boolean
    callerSuperadminSlot?: number | null
    creatorSuperadminSlot?: number | null
  }
): TemplatePermissionResult {
  const originKind = classifyTemplateOrigin(tpl, {
    userId: actor.userId,
    ownerUserId: actor.ownerUserId,
  })
  const isLoggedIn = Boolean(actor.userId)
  const suspended = Boolean(actor.isSuspended)
  const isStarter = isStarterTemplateId(tpl.id)
  const isOwnedByPermanentOwner = Boolean(
    actor.ownerUserId && tpl.creator_id && tpl.creator_id === actor.ownerUserId
  )
  const isPlatformCurated = Boolean(tpl.is_platform_approved || tpl.is_featured)
  const isOwn = Boolean(actor.userId && tpl.creator_id === actor.userId)
  const protectedBySlotRank = Boolean(
    actor.isSuperAdmin &&
      !actor.isPlatformOwner &&
      !isOwn &&
      actor.creatorSuperadminSlot != null &&
      (actor.callerSuperadminSlot == null || actor.callerSuperadminSlot >= actor.creatorSuperadminSlot)
  )

  if (!isLoggedIn || suspended) {
    return {
      canEditDirect: false,
      canCustomizeCopy: false,
      canDelete: false,
      canApproveOrFeature: false,
      originKind,
      reasonIfLocked: suspended
        ? 'Suspended accounts cannot modify or delete templates.'
        : 'Sign in required to customize or manage templates.',
    }
  }

  if (actor.isPlatformOwner) {
    return {
      canEditDirect: true,
      canCustomizeCopy: true,
      canDelete: true,
      canApproveOrFeature: !isStarter,
      originKind,
      reasonIfLocked: null,
    }
  }

  if (actor.isSuperAdmin) {
    if (isOwnedByPermanentOwner) {
      return {
        canEditDirect: false,
        canCustomizeCopy: true,
        canDelete: false,
        canApproveOrFeature: false,
        originKind,
        reasonIfLocked: 'Owner-stewarded templates can only be modified or deleted by the permanent Owner.',
      }
    }
    if (protectedBySlotRank) {
      return {
        canEditDirect: false,
        canCustomizeCopy: true,
        canDelete: false,
        canApproveOrFeature: false,
        originKind,
        reasonIfLocked: 'Protected by Superadmin slot hierarchy.',
      }
    }
    return {
      canEditDirect: true,
      canCustomizeCopy: true,
      canDelete: true,
      canApproveOrFeature: !isStarter,
      originKind,
      reasonIfLocked: null,
    }
  }

  if (actor.isPlatformAdmin) {
    if (isOwnedByPermanentOwner || isStarter) {
      return {
        canEditDirect: false,
        canCustomizeCopy: true,
        canDelete: false,
        canApproveOrFeature: false,
        originKind,
        reasonIfLocked: 'Built-in starter and Owner templates are managed by Superadmins or the Owner.',
      }
    }
    // Ordinary Admins never hold permanent deletion privileges on public/community/foreign templates;
    // only private, unapproved own drafts may be deleted directly (otherwise submit a Deletion Request).
    const canDeleteOwnPrivateDraft = isOwn && tpl.is_public === false && !isPlatformCurated
    return {
      canEditDirect: true,
      canCustomizeCopy: true,
      canDelete: canDeleteOwnPrivateDraft,
      canApproveOrFeature: true,
      originKind,
      reasonIfLocked: !canDeleteOwnPrivateDraft
        ? 'Admins cannot permanently delete public or foreign templates; submit a Deletion Request for Owner/Superadmin review.'
        : null,
    }
  }

  // Ordinary authenticated user
  if (isOwn && !isStarter) {
    if (isPlatformCurated) {
      return {
        canEditDirect: false,
        canCustomizeCopy: true,
        canDelete: false,
        canApproveOrFeature: false,
        originKind,
        reasonIfLocked:
          'Approved/featured templates remain locked for catalog stability. Customize a personal copy or contact moderators to unpublish/delete.',
      }
    }
    return {
      canEditDirect: true,
      canCustomizeCopy: true,
      canDelete: true,
      canApproveOrFeature: false,
      originKind,
      reasonIfLocked: null,
    }
  }

  return {
    canEditDirect: false,
    canCustomizeCopy: true,
    canDelete: false,
    canApproveOrFeature: false,
    originKind,
    reasonIfLocked: 'Only the creator or authorized administrators can edit or delete this template directly.',
  }
}

export function normalizeTemplateText(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/\([^)]*\)/g, ' ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

export interface DuplicateTemplateCluster {
  clusterKey: string
  normalizedTitle: string
  templates: Template[]
  matchReason: string
  hasCategoryOrTypeMismatch: boolean
  hasDistinctPurposeWarning: boolean
}

export interface TemplateMergeReferenceCounts {
  favourites: number
  copies: number
  likes: number
  votes: number
  comments: number
}

export interface TemplateMergeImpactPreview {
  primary: Template
  secondary: Template
  counts: TemplateMergeReferenceCounts
  attributionSummary: string
  categoryOrTypeWarning: boolean
  distinctPurposeWarning: boolean
  nonDestructiveNote: string
}

export function findDuplicateTemplateClusters(templates: Template[]): DuplicateTemplateCluster[] {
  const active = templates.filter(
    (t) => t.moderation_status !== 'removed' && !t.merged_into_template_id
  )
  const byTitle = new Map<string, Template[]>()
  for (const tpl of active) {
    const key = normalizeTemplateText(tpl.title || '')
    if (key.length < 3) continue
    const arr = byTitle.get(key) ?? []
    arr.push(tpl)
    byTitle.set(key, arr)
  }

  const clusters: DuplicateTemplateCluster[] = []
  for (const [normTitle, list] of byTitle.entries()) {
    if (list.length < 2) continue
    const cats = new Set(list.map((t) => (t.category || '').trim().toLowerCase()))
    const types = new Set(list.map((t) => t.template_type))
    const ratios = new Set(
      list.map((t) => String((t.payload as { aspectRatio?: string } | undefined)?.aspectRatio || '16:9'))
    )
    const hasCategoryOrTypeMismatch = cats.size > 1 || types.size > 1
    const hasDistinctPurposeWarning = hasCategoryOrTypeMismatch || ratios.size > 1

    clusters.push({
      clusterKey: normTitle,
      normalizedTitle: normTitle,
      templates: [...list].sort((a, b) => (a.created_at || '').localeCompare(b.created_at || '')),
      matchReason: hasDistinctPurposeWarning
        ? `${list.length} templates share "${normTitle}" with different categories, types, or aspect ratios — confirm intent before merging.`
        : `${list.length} template records share the normalized title "${normTitle}".`,
      hasCategoryOrTypeMismatch,
      hasDistinctPurposeWarning,
    })
  }

  return clusters.sort((a, b) => b.templates.length - a.templates.length || a.normalizedTitle.localeCompare(b.normalizedTitle))
}

export function buildTemplateMergeImpactPreview(params: {
  primary: Template
  secondary: Template
  counts?: Partial<TemplateMergeReferenceCounts>
}): TemplateMergeImpactPreview {
  const { primary, secondary } = params
  const counts: TemplateMergeReferenceCounts = {
    favourites: params.counts?.favourites ?? 0,
    copies: params.counts?.copies ?? 0,
    likes: params.counts?.likes ?? 0,
    votes: params.counts?.votes ?? 0,
    comments: params.counts?.comments ?? 0,
  }
  const priCreator = primary.creator_id || '@ashlon-braganca (Owner)'
  const secCreator = secondary.creator_id || '@ashlon-braganca (Owner)'
  const attributionSummary =
    priCreator === secCreator
      ? `Both template records belong to ${priCreator}.`
      : `Preserves Canonical creator (${priCreator}); Duplicate record (${secCreator}) stays archived with full recovery snapshot.`

  const priRatio = String((primary.payload as { aspectRatio?: string } | undefined)?.aspectRatio || '16:9')
  const secRatio = String((secondary.payload as { aspectRatio?: string } | undefined)?.aspectRatio || '16:9')
  const categoryOrTypeWarning =
    primary.category.trim().toLowerCase() !== secondary.category.trim().toLowerCase() ||
    primary.template_type !== secondary.template_type
  const distinctPurposeWarning = categoryOrTypeWarning || priRatio !== secRatio

  return {
    primary,
    secondary,
    counts,
    attributionSummary,
    categoryOrTypeWarning,
    distinctPurposeWarning,
    nonDestructiveNote:
      'Merging transfers favourites, template copies, likes, votes, comments, and usage totals to the canonical template while soft-archiving the duplicate safely (recoverable via Merge History). User-created templates are never removed automatically.',
  }
}
