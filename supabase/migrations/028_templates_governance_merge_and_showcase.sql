-- ============================================================================
-- Migration 028 (UNAPPLIED LOCAL DRAFT FOR REVIEW):
-- Template Permissions, Deletion Integrity, Duplicate Template Merge/Restore,
-- Starter Suppression Persistence, and Top-9 Creator Showcase Preferences
-- Preserves all Phase 1-4 migrations (001-027) cleanly.
-- ============================================================================

BEGIN;

-- 1. Ensure least-privilege grants on public.templates exist explicitly
GRANT SELECT ON TABLE public.templates TO anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.templates TO authenticated;

-- 2. Attribute ONLY unowned seeded/platform templates (`creator_id IS NULL`)
--    to permanent Owner (@ashlon-braganca), preserving all third-party creators.
DO $$
DECLARE
  v_owner_id UUID;
  v_backfilled INT := 0;
BEGIN
  SELECT owner_user_id INTO v_owner_id FROM public.platform_owner LIMIT 1;
  IF v_owner_id IS NULL THEN
    RAISE EXCEPTION 'Migration 028 aborted: platform_owner row not found.';
  END IF;

  UPDATE public.templates
  SET creator_id = v_owner_id,
      updated_at = NOW()
  WHERE creator_id IS NULL;

  GET DIAGNOSTICS v_backfilled = ROW_COUNT;
  IF v_backfilled > 0 THEN
    INSERT INTO public.activity_logs (actor_id, action, resource_type, summary, metadata)
    VALUES (
      v_owner_id,
      'owner_template_attribution_backfill',
      'template',
      format('Attributed %s previously unowned platform templates to the permanent Owner.', v_backfilled),
      jsonb_build_object('updated_count', v_backfilled, 'owner_user_id', v_owner_id)
    );
  END IF;
END $$;

-- 3. Persistent setting & atomic RPCs for suppressed built-in starter template IDs (`tpl-*`)
--    Only permanent Owner or active Superadmins may modify platform-wide starter suppression.
INSERT INTO public.platform_settings (key, value, description, is_public)
VALUES (
  'suppressed_starter_templates',
  '{"ids":[]}'::jsonb,
  'Public list of built-in starter template IDs archived/suppressed by Owner or Superadmins',
  TRUE
)
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION public.get_public_suppressed_starter_templates()
RETURNS JSONB
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT COALESCE(
    (
      SELECT ps.value->'ids'
      FROM public.platform_settings ps
      WHERE ps.key = 'suppressed_starter_templates'
        AND ps.is_public = TRUE
      LIMIT 1
    ),
    '[]'::jsonb
  );
$$;
ALTER FUNCTION public.get_public_suppressed_starter_templates() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.get_public_suppressed_starter_templates() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_public_suppressed_starter_templates() TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.superadmin_suppress_starter_template(
  p_starter_id TEXT,
  p_suppress BOOLEAN DEFAULT TRUE
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_clean_id TEXT := LOWER(TRIM(COALESCE(p_starter_id, '')));
  v_current_ids TEXT[] := '{}'::text[];
  v_next_ids TEXT[] := '{}'::text[];
BEGIN
  IF v_uid IS NULL OR NOT public.is_super_admin(v_uid) OR public.is_user_suspended(v_uid) THEN
    RAISE EXCEPTION 'Only the permanent Owner or an active Superadmin may archive or restore built-in starter templates.';
  END IF;

  IF v_clean_id !~ '^tpl-[a-z0-9-]{2,80}$' THEN
    RAISE EXCEPTION 'Invalid built-in starter template identifier.';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('lc_suppressed_starter_templates'));

  SELECT COALESCE(
    ARRAY(
      SELECT DISTINCT LOWER(TRIM(val))
      FROM public.platform_settings ps,
           jsonb_array_elements_text(COALESCE(ps.value->'ids', '[]'::jsonb)) AS t(val)
      WHERE ps.key = 'suppressed_starter_templates'
        AND TRIM(val) <> ''
    ),
    '{}'::text[]
  )
  INTO v_current_ids;

  IF COALESCE(p_suppress, TRUE) THEN
    SELECT ARRAY(SELECT DISTINCT unnest(v_current_ids || ARRAY[v_clean_id])) INTO v_next_ids;
  ELSE
    SELECT ARRAY(SELECT x FROM unnest(v_current_ids) AS t(x) WHERE x <> v_clean_id) INTO v_next_ids;
  END IF;

  INSERT INTO public.platform_settings (key, value, description, is_public, updated_by)
  VALUES (
    'suppressed_starter_templates',
    jsonb_build_object('ids', to_jsonb(COALESCE(v_next_ids, '{}'::text[]))),
    'Public list of built-in starter template IDs archived/suppressed by Owner or Superadmins',
    TRUE,
    v_uid
  )
  ON CONFLICT (key) DO UPDATE
  SET value = EXCLUDED.value,
      is_public = TRUE,
      updated_by = v_uid,
      updated_at = NOW();

  INSERT INTO public.activity_logs (actor_id, action, resource_type, summary, metadata)
  VALUES (
    v_uid,
    CASE WHEN COALESCE(p_suppress, TRUE) THEN 'starter_template_suppressed' ELSE 'starter_template_restored' END,
    'template',
    format('%s built-in starter template "%s".', CASE WHEN COALESCE(p_suppress, TRUE) THEN 'Archived' ELSE 'Restored' END, v_clean_id),
    jsonb_build_object('starter_id', v_clean_id, 'suppressed', COALESCE(p_suppress, TRUE))
  );

  RETURN jsonb_build_object('ids', to_jsonb(COALESCE(v_next_ids, '{}'::text[])));
END;
$$;
ALTER FUNCTION public.superadmin_suppress_starter_template(TEXT, BOOLEAN) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.superadmin_suppress_starter_template(TEXT, BOOLEAN) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.superadmin_suppress_starter_template(TEXT, BOOLEAN) TO authenticated;

-- 4. Hierarchical Template Permission Model (Trigger + RLS + Explicit RPC):
--    - Permanent Owner: full authority across all templates
--    - Active Superadmins: manage & delete templates NOT owned by permanent Owner
--    - Active Admins (non-Superadmin): moderate non-Owner/non-Superadmin community items;
--      cannot delete Owner, Superadmin, platform-approved/featured, or another user's private draft
--    - Active Regular Users: create, edit, and delete their OWN non-approved/non-featured templates
--    - Suspended Users: blocked from all template mutations & deletions
CREATE OR REPLACE FUNCTION public.can_delete_template_by_actor(p_template_id UUID, p_actor_id UUID DEFAULT auth.uid())
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_tpl public.templates%ROWTYPE;
  v_owner_id UUID;
  v_actor_is_owner BOOLEAN := FALSE;
  v_actor_is_super BOOLEAN := FALSE;
  v_actor_is_admin BOOLEAN := FALSE;
  v_target_is_super BOOLEAN := FALSE;
BEGIN
  -- Strictly bind p_actor_id to the live caller auth.uid() to prevent cross-account probing
  IF p_template_id IS NULL OR p_actor_id IS NULL OR auth.uid() IS NULL OR p_actor_id <> auth.uid() THEN
    RETURN FALSE;
  END IF;
  IF public.is_user_suspended(p_actor_id) THEN
    RETURN FALSE;
  END IF;

  SELECT * INTO v_tpl FROM public.templates WHERE id = p_template_id;
  IF NOT FOUND THEN
    RETURN FALSE;
  END IF;

  SELECT owner_user_id INTO v_owner_id FROM public.platform_owner LIMIT 1;
  v_actor_is_owner := public.is_platform_owner(p_actor_id);
  IF v_actor_is_owner THEN
    RETURN TRUE;
  END IF;

  v_actor_is_super := public.is_super_admin(p_actor_id);
  v_actor_is_admin := public.is_platform_admin(p_actor_id);

  -- Never allow non-Owners to delete templates owned by the permanent Owner
  IF v_tpl.creator_id IS NOT NULL AND v_tpl.creator_id = v_owner_id THEN
    RETURN FALSE;
  END IF;

  IF v_actor_is_super THEN
    RETURN TRUE;
  END IF;

  -- Non-Superadmin Admins may delete own unapproved items OR public unapproved community items (not Superadmin/Owner/approved/featured/private-other)
  IF v_actor_is_admin THEN
    IF v_tpl.creator_id IS NULL THEN
      RETURN FALSE;
    END IF;
    SELECT EXISTS (
      SELECT 1 FROM public.superadmin_slots ss WHERE ss.user_id = v_tpl.creator_id
    ) INTO v_target_is_super;
    IF v_target_is_super THEN
      RETURN FALSE;
    END IF;
    IF v_tpl.is_platform_approved OR v_tpl.is_featured THEN
      RETURN FALSE;
    END IF;
    IF v_tpl.creator_id IS DISTINCT FROM p_actor_id AND COALESCE(v_tpl.is_public, FALSE) = FALSE THEN
      RETURN FALSE;
    END IF;
    RETURN TRUE;
  END IF;

  -- Regular active creators can delete ONLY their own unapproved/non-featured templates
  RETURN (
    v_tpl.creator_id = p_actor_id
    AND COALESCE(v_tpl.is_platform_approved, FALSE) = FALSE
    AND COALESCE(v_tpl.is_featured, FALSE) = FALSE
  );
END;
$$;
ALTER FUNCTION public.can_delete_template_by_actor(UUID, UUID) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.can_delete_template_by_actor(UUID, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.can_delete_template_by_actor(UUID, UUID) TO authenticated;

CREATE OR REPLACE FUNCTION public.protect_template_ownership_and_moderation()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_owner_id UUID;
  v_is_trusted_service BOOLEAN := FALSE;
  v_is_owner BOOLEAN := FALSE;
  v_is_super BOOLEAN := FALSE;
  v_is_admin BOOLEAN := FALSE;
  v_target_is_super BOOLEAN := FALSE;
BEGIN
  v_is_trusted_service := (current_user = 'service_role')
    OR (
      current_user IN ('postgres', 'supabase_admin')
      AND session_user IN ('postgres', 'supabase_admin')
      AND v_uid IS NULL
    );

  IF v_is_trusted_service THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;

  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authenticated session required to modify templates.';
  END IF;

  IF public.is_user_suspended(v_uid) THEN
    RAISE EXCEPTION 'Suspended accounts cannot modify or delete templates.';
  END IF;

  SELECT owner_user_id INTO v_owner_id FROM public.platform_owner LIMIT 1;
  v_is_owner := public.is_platform_owner(v_uid);
  v_is_super := public.is_super_admin(v_uid);
  v_is_admin := public.is_platform_admin(v_uid);

  IF TG_OP = 'DELETE' THEN
    IF NOT public.can_delete_template_by_actor(OLD.id, v_uid) THEN
      IF OLD.creator_id = v_owner_id AND NOT v_is_owner THEN
        RAISE EXCEPTION 'Only the permanent Owner may delete Owner-managed templates.';
      ELSIF (OLD.is_platform_approved OR OLD.is_featured) AND NOT v_is_super THEN
        RAISE EXCEPTION 'Only the Owner or an active Superadmin may delete platform-approved or featured templates.';
      ELSE
        RAISE EXCEPTION 'You do not have permission to delete this template.';
      END IF;
    END IF;
    IF EXISTS (
      SELECT 1 FROM public.template_merge_history mh
      WHERE (mh.canonical_template_id = OLD.id OR mh.merged_template_id = OLD.id)
        AND mh.merge_status = 'merged'
    ) THEN
      RAISE EXCEPTION 'Cannot permanently delete a template involved in an active merge history entry. Restore the merge first.';
    END IF;
    RETURN OLD;
  END IF;

  IF NOT public.is_approved_media_url(NEW.preview_url, 'catalog') THEN
    RAISE EXCEPTION 'Invalid or unapproved template preview_url.';
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NOT v_is_admin THEN
      IF NEW.creator_id IS DISTINCT FROM v_uid
         OR NEW.is_featured IS TRUE
         OR NEW.is_platform_approved IS TRUE
         OR NEW.approved_by IS NOT NULL
         OR NEW.approved_at IS NOT NULL
         OR COALESCE(NEW.moderation_note, '') <> ''
         OR NEW.moderated_by IS NOT NULL
         OR NEW.moderated_at IS NOT NULL
         OR NEW.moderation_status NOT IN ('published', 'unpublished') THEN
        RAISE EXCEPTION 'Only an authorized administrator can set template approval, featured, or moderation fields.';
      END IF;
    ELSE
      IF NEW.moderation_status IN ('hidden', 'removed') THEN
        NEW.is_platform_approved := FALSE;
        NEW.is_featured := FALSE;
      END IF;
      IF NEW.is_featured IS TRUE AND NEW.is_platform_approved IS NOT TRUE THEN
        NEW.is_platform_approved := TRUE;
      END IF;
      IF NEW.is_platform_approved IS TRUE THEN
        NEW.approved_by := COALESCE(NEW.approved_by, v_uid);
        NEW.approved_at := COALESCE(NEW.approved_at, NOW());
      ELSE
        NEW.approved_by := NULL;
        NEW.approved_at := NULL;
      END IF;
    END IF;
    RETURN NEW;
  END IF;

  -- Prevent ordinary Admins/Superadmins from altering Owner-created templates
  IF OLD.creator_id = v_owner_id AND NOT v_is_owner THEN
    RAISE EXCEPTION 'Only the permanent Owner may modify Owner-managed templates.';
  END IF;

  -- Prevent non-Superadmin Admins from altering Superadmin-created templates
  IF OLD.creator_id IS NOT NULL AND NOT v_is_super THEN
    SELECT EXISTS (SELECT 1 FROM public.superadmin_slots ss WHERE ss.user_id = OLD.creator_id) INTO v_target_is_super;
    IF v_target_is_super THEN
      RAISE EXCEPTION 'Only the Owner or a Superadmin may modify Superadmin-created templates.';
    END IF;
  END IF;

  IF OLD.creator_id IS NOT NULL AND NEW.creator_id IS DISTINCT FROM OLD.creator_id THEN
    RAISE EXCEPTION 'Original template creator attribution (templates.creator_id) cannot be altered.';
  END IF;

  IF OLD.creator_id IS NULL AND NEW.creator_id IS NOT NULL AND NOT v_is_admin THEN
    RAISE EXCEPTION 'Only an authorized administrator can assign ownership on a platform template.';
  END IF;

  IF NOT v_is_admin THEN
    IF OLD.is_platform_approved OR OLD.is_featured THEN
      RAISE EXCEPTION 'Platform-approved or featured templates cannot be modified by non-administrators.';
    END IF;
    IF NEW.is_featured IS DISTINCT FROM OLD.is_featured
       OR NEW.is_platform_approved IS DISTINCT FROM OLD.is_platform_approved
       OR NEW.approved_by IS DISTINCT FROM OLD.approved_by
       OR NEW.approved_at IS DISTINCT FROM OLD.approved_at
       OR NEW.moderation_note IS DISTINCT FROM OLD.moderation_note
       OR NEW.moderated_by IS DISTINCT FROM OLD.moderated_by
       OR NEW.moderated_at IS DISTINCT FROM OLD.moderated_at
       OR NEW.moderation_status IN ('hidden', 'removed')
       OR (OLD.moderation_status IN ('hidden', 'removed')
           AND NEW.moderation_status IS DISTINCT FROM OLD.moderation_status) THEN
      RAISE EXCEPTION 'Only an authorized administrator can modify template approval, featured, or moderated status.';
    END IF;
  ELSE
    IF NEW.moderation_status IN ('hidden', 'removed') THEN
      NEW.is_platform_approved := FALSE;
      NEW.is_featured := FALSE;
    ELSIF NEW.is_featured IS TRUE AND NEW.is_platform_approved IS NOT TRUE THEN
      NEW.is_platform_approved := TRUE;
    END IF;

    IF NEW.is_platform_approved IS TRUE AND OLD.is_platform_approved IS NOT TRUE THEN
      NEW.approved_by := v_uid;
      NEW.approved_at := NOW();
    ELSIF NEW.is_platform_approved IS FALSE THEN
      NEW.approved_by := NULL;
      NEW.approved_at := NULL;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.protect_template_ownership_and_moderation() FROM PUBLIC;

DROP POLICY IF EXISTS "Creators or admins update templates" ON public.templates;
CREATE POLICY "Creators or admins update templates"
  ON public.templates FOR UPDATE TO authenticated
  USING (
    public.is_platform_owner(auth.uid())
    OR (
      public.is_super_admin(auth.uid())
      AND NOT public.is_user_suspended(auth.uid())
      AND creator_id IS DISTINCT FROM (SELECT po.owner_user_id FROM public.platform_owner po LIMIT 1)
    )
    OR (
      public.is_platform_admin(auth.uid())
      AND NOT public.is_user_suspended(auth.uid())
      AND creator_id IS DISTINCT FROM (SELECT po.owner_user_id FROM public.platform_owner po LIMIT 1)
      AND NOT EXISTS (SELECT 1 FROM public.superadmin_slots ss WHERE ss.user_id = creator_id)
    )
    OR (
      creator_id = auth.uid()
      AND NOT public.is_user_suspended(auth.uid())
      AND is_featured = FALSE
      AND is_platform_approved = FALSE
    )
  )
  WITH CHECK (
    public.is_platform_owner(auth.uid())
    OR (
      public.is_super_admin(auth.uid())
      AND NOT public.is_user_suspended(auth.uid())
      AND creator_id IS DISTINCT FROM (SELECT po.owner_user_id FROM public.platform_owner po LIMIT 1)
    )
    OR (
      public.is_platform_admin(auth.uid())
      AND NOT public.is_user_suspended(auth.uid())
      AND creator_id IS DISTINCT FROM (SELECT po.owner_user_id FROM public.platform_owner po LIMIT 1)
      AND NOT EXISTS (SELECT 1 FROM public.superadmin_slots ss WHERE ss.user_id = creator_id)
    )
    OR (
      creator_id = auth.uid()
      AND NOT public.is_user_suspended(auth.uid())
      AND moderation_status IN ('published', 'unpublished')
      AND is_featured = FALSE
      AND is_platform_approved = FALSE
    )
  );

DROP POLICY IF EXISTS "Creators or admins delete templates" ON public.templates;
CREATE POLICY "Creators or admins delete templates"
  ON public.templates FOR DELETE TO authenticated
  USING (public.can_delete_template_by_actor(id, auth.uid()));

-- Explicit safe deletion RPC with clear error feedback, polymorphic orphan cleanup & audit logging
CREATE OR REPLACE FUNCTION public.delete_template_safe(p_template_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_tpl public.templates%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Sign in required to delete templates.';
  END IF;
  IF public.is_user_suspended(v_uid) THEN
    RAISE EXCEPTION 'Suspended accounts cannot delete templates.';
  END IF;
  IF p_template_id IS NULL THEN
    RAISE EXCEPTION 'Template ID is required.';
  END IF;

  SELECT * INTO v_tpl FROM public.templates WHERE id = p_template_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Template not found or already deleted.';
  END IF;

  IF NOT public.can_delete_template_by_actor(p_template_id, v_uid) THEN
    RAISE EXCEPTION 'You are not authorized to delete "%" under current template permissions.', v_tpl.title;
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.template_merge_history mh
    WHERE (mh.canonical_template_id = p_template_id OR mh.merged_template_id = p_template_id)
      AND mh.merge_status = 'merged'
  ) THEN
    RAISE EXCEPTION 'Cannot delete "%" because it is part of an active duplicate merge. Restore the merge first.', v_tpl.title;
  END IF;

  -- Clean up polymorphic references without ON DELETE CASCADE
  DELETE FROM public.content_likes WHERE content_type = 'template' AND content_id = p_template_id;
  DELETE FROM public.content_votes WHERE content_type = 'template' AND content_id = p_template_id;
  DELETE FROM public.comments WHERE resource_type = 'template' AND resource_id = p_template_id;
  DELETE FROM public.shared_links WHERE resource_type = 'template' AND resource_id = p_template_id;
  UPDATE public.content_reports
  SET status = 'resolved',
      moderation_note = COALESCE(NULLIF(moderation_note, ''), 'Referenced template permanently deleted.'),
      action_taken = 'template_deleted',
      resolved_by = v_uid,
      resolved_at = NOW()
  WHERE content_type = 'template' AND content_id = p_template_id AND status IN ('pending', 'investigating');

  DELETE FROM public.templates WHERE id = p_template_id;

  INSERT INTO public.activity_logs (actor_id, action, resource_type, resource_id, summary, metadata)
  VALUES (
    v_uid,
    'template_deleted',
    'template',
    p_template_id,
    format('Deleted template "%s".', v_tpl.title),
    jsonb_build_object('template_id', p_template_id, 'creator_id', v_tpl.creator_id)
  );

  RETURN jsonb_build_object('deleted', TRUE, 'id', p_template_id);
END;
$$;
ALTER FUNCTION public.delete_template_safe(UUID) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.delete_template_safe(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.delete_template_safe(UUID) TO authenticated;

-- 5. Soft-merge linkage & recoverable Merge History for duplicate templates
ALTER TABLE public.templates
  ADD COLUMN IF NOT EXISTS merged_into_template_id UUID REFERENCES public.templates(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_templates_merged_into ON public.templates(merged_into_template_id)
  WHERE merged_into_template_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.template_merge_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  canonical_template_id UUID NOT NULL REFERENCES public.templates(id) ON DELETE CASCADE,
  merged_template_id UUID NOT NULL REFERENCES public.templates(id) ON DELETE CASCADE,
  canonical_template_title TEXT NOT NULL,
  merged_template_title TEXT NOT NULL,
  merged_template_snapshot JSONB NOT NULL,
  moved_references JSONB NOT NULL DEFAULT '{}'::jsonb,
  merged_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  merge_reason TEXT NOT NULL DEFAULT '',
  merge_status TEXT NOT NULL DEFAULT 'merged' CHECK (merge_status IN ('merged', 'reverted')),
  reverted_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  reverted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (canonical_template_id <> merged_template_id)
);

CREATE INDEX IF NOT EXISTS idx_template_merge_history_created
  ON public.template_merge_history(created_at DESC);

ALTER TABLE public.template_merge_history ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Admins view template merge history" ON public.template_merge_history;
CREATE POLICY "Admins view template merge history" ON public.template_merge_history
  FOR SELECT TO authenticated
  USING (public.is_platform_admin(auth.uid()));

GRANT SELECT ON public.template_merge_history TO authenticated;

DROP TRIGGER IF EXISTS trg_audit_template_merge_history ON public.template_merge_history;
CREATE TRIGGER trg_audit_template_merge_history
  AFTER INSERT OR UPDATE OR DELETE ON public.template_merge_history
  FOR EACH ROW EXECUTE FUNCTION public.trg_capture_platform_audit();

CREATE OR REPLACE FUNCTION public.get_template_merge_reference_counts_admin(p_template_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_platform_admin(auth.uid()) OR public.is_user_suspended(auth.uid()) THEN
    RAISE EXCEPTION 'Active platform administrator authorization required.';
  END IF;
  IF p_template_id IS NULL THEN
    RETURN NULL;
  END IF;

  RETURN jsonb_build_object(
    'favourites', (SELECT COUNT(*)::INT FROM public.template_favourites WHERE template_id = p_template_id),
    'copies', (SELECT COUNT(*)::INT FROM public.template_copies WHERE template_id = p_template_id),
    'likes', (SELECT COUNT(*)::INT FROM public.content_likes WHERE content_type = 'template' AND content_id = p_template_id),
    'votes', (SELECT COUNT(*)::INT FROM public.content_votes WHERE content_type = 'template' AND content_id = p_template_id),
    'comments', (SELECT COUNT(*)::INT FROM public.comments WHERE resource_type = 'template' AND resource_id = p_template_id)
  );
END;
$$;
ALTER FUNCTION public.get_template_merge_reference_counts_admin(UUID) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.get_template_merge_reference_counts_admin(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_template_merge_reference_counts_admin(UUID) TO authenticated;

CREATE OR REPLACE FUNCTION public.admin_merge_duplicate_templates(
  p_primary_template_id UUID,
  p_secondary_template_id UUID,
  p_reason TEXT DEFAULT ''
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_owner_id UUID;
  v_pri public.templates%ROWTYPE;
  v_sec public.templates%ROWTYPE;
  v_first_id UUID;
  v_second_id UUID;
  v_copy_ids UUID[];
  v_comment_ids UUID[];
  v_sec_fav_users UUID[];
  v_ins_fav_users UUID[];
  v_sec_like_users UUID[];
  v_ins_like_users UUID[];
  v_sec_votes JSONB;
  v_ins_vote_users UUID[];
  v_pri_after_updated_at TIMESTAMPTZ;
  v_sec_after_updated_at TIMESTAMPTZ;
  v_merge_id UUID;
BEGIN
  IF v_uid IS NULL OR NOT public.is_super_admin(v_uid) OR public.is_user_suspended(v_uid) THEN
    RAISE EXCEPTION 'Active Owner or Superadmin authorization required to merge duplicate templates.';
  END IF;
  IF p_primary_template_id IS NULL OR p_secondary_template_id IS NULL OR p_primary_template_id = p_secondary_template_id THEN
    RAISE EXCEPTION 'Two distinct template IDs are required for merge.';
  END IF;

  SELECT owner_user_id INTO v_owner_id FROM public.platform_owner LIMIT 1;
  v_first_id := LEAST(p_primary_template_id, p_secondary_template_id);
  v_second_id := GREATEST(p_primary_template_id, p_secondary_template_id);
  PERFORM pg_advisory_xact_lock(hashtext('lc_tpl_merge:' || v_first_id::text || ':' || v_second_id::text));

  PERFORM 1 FROM public.templates WHERE id = v_first_id FOR UPDATE;
  PERFORM 1 FROM public.templates WHERE id = v_second_id FOR UPDATE;

  SELECT * INTO v_pri FROM public.templates WHERE id = p_primary_template_id;
  SELECT * INTO v_sec FROM public.templates WHERE id = p_secondary_template_id;

  IF v_pri.id IS NULL OR v_sec.id IS NULL THEN
    RAISE EXCEPTION 'Canonical or duplicate template could not be found.';
  END IF;
  IF (v_sec.creator_id = v_owner_id OR v_pri.creator_id = v_owner_id) AND NOT public.is_platform_owner(v_uid) THEN
    RAISE EXCEPTION 'Only the permanent Owner may merge Owner-managed templates.';
  END IF;
  IF v_pri.merged_into_template_id IS NOT NULL THEN
    RAISE EXCEPTION 'Canonical template has already been merged earlier.';
  END IF;
  IF v_sec.merged_into_template_id IS NOT NULL THEN
    RAISE EXCEPTION 'Duplicate template was already merged earlier (repeat merge blocked).';
  END IF;

  UPDATE public.templates
  SET tags = (SELECT ARRAY(SELECT DISTINCT unnest(COALESCE(v_pri.tags, '{}') || COALESCE(v_sec.tags, '{}')))),
      use_count = COALESCE(v_pri.use_count, 0) + COALESCE(v_sec.use_count, 0),
      preview_url = CASE WHEN COALESCE(TRIM(v_pri.preview_url), '') = '' THEN COALESCE(v_sec.preview_url, '') ELSE v_pri.preview_url END,
      updated_at = NOW()
  WHERE id = p_primary_template_id
  RETURNING updated_at INTO v_pri_after_updated_at;

  SELECT COALESCE(array_agg(id), '{}'::uuid[]) INTO v_copy_ids
  FROM public.template_copies WHERE template_id = p_secondary_template_id;

  SELECT COALESCE(array_agg(id), '{}'::uuid[]) INTO v_comment_ids
  FROM public.comments WHERE resource_type = 'template' AND resource_id = p_secondary_template_id;

  SELECT COALESCE(array_agg(user_id), '{}'::uuid[]) INTO v_sec_fav_users
  FROM public.template_favourites WHERE template_id = p_secondary_template_id;

  SELECT COALESCE(array_agg(sf.user_id), '{}'::uuid[]) INTO v_ins_fav_users
  FROM public.template_favourites sf
  WHERE sf.template_id = p_secondary_template_id
    AND NOT EXISTS (
      SELECT 1 FROM public.template_favourites pf
      WHERE pf.template_id = p_primary_template_id AND pf.user_id = sf.user_id
    );

  SELECT COALESCE(array_agg(user_id), '{}'::uuid[]) INTO v_sec_like_users
  FROM public.content_likes
  WHERE content_type = 'template' AND content_id = p_secondary_template_id;

  SELECT COALESCE(array_agg(sl.user_id), '{}'::uuid[]) INTO v_ins_like_users
  FROM public.content_likes sl
  WHERE sl.content_type = 'template' AND sl.content_id = p_secondary_template_id
    AND NOT EXISTS (
      SELECT 1 FROM public.content_likes pl
      WHERE pl.content_type = 'template' AND pl.content_id = p_primary_template_id AND pl.user_id = sl.user_id
    );

  SELECT COALESCE(
    jsonb_agg(jsonb_build_object('user_id', user_id, 'vote_value', vote_value)),
    '[]'::jsonb
  ) INTO v_sec_votes
  FROM public.content_votes
  WHERE content_type = 'template' AND content_id = p_secondary_template_id;

  SELECT COALESCE(array_agg(sv.user_id), '{}'::uuid[]) INTO v_ins_vote_users
  FROM public.content_votes sv
  WHERE sv.content_type = 'template' AND sv.content_id = p_secondary_template_id
    AND NOT EXISTS (
      SELECT 1 FROM public.content_votes pv
      WHERE pv.content_type = 'template' AND pv.content_id = p_primary_template_id AND pv.user_id = sv.user_id
    );

  INSERT INTO public.template_favourites (user_id, template_id)
  SELECT user_id, p_primary_template_id FROM public.template_favourites WHERE template_id = p_secondary_template_id
  ON CONFLICT (user_id, template_id) DO NOTHING;
  DELETE FROM public.template_favourites WHERE template_id = p_secondary_template_id;

  INSERT INTO public.content_likes (user_id, content_type, content_id)
  SELECT user_id, 'template', p_primary_template_id FROM public.content_likes
  WHERE content_type = 'template' AND content_id = p_secondary_template_id
  ON CONFLICT (user_id, content_type, content_id) DO NOTHING;
  DELETE FROM public.content_likes WHERE content_type = 'template' AND content_id = p_secondary_template_id;

  INSERT INTO public.content_votes (user_id, content_type, content_id, vote_value)
  SELECT user_id, 'template', p_primary_template_id, vote_value FROM public.content_votes
  WHERE content_type = 'template' AND content_id = p_secondary_template_id
  ON CONFLICT (user_id, content_type, content_id) DO NOTHING;
  DELETE FROM public.content_votes WHERE content_type = 'template' AND content_id = p_secondary_template_id;

  UPDATE public.template_copies SET template_id = p_primary_template_id WHERE template_id = p_secondary_template_id;
  UPDATE public.comments SET resource_id = p_primary_template_id WHERE resource_type = 'template' AND resource_id = p_secondary_template_id;

  UPDATE public.templates
  SET is_public = FALSE,
      is_featured = FALSE,
      is_platform_approved = FALSE,
      moderation_status = 'removed',
      merged_into_template_id = p_primary_template_id,
      moderated_by = v_uid,
      moderated_at = NOW(),
      moderation_note = COALESCE(NULLIF(TRIM(p_reason), ''), 'Merged into canonical template ' || p_primary_template_id::text),
      updated_at = NOW()
  WHERE id = p_secondary_template_id
  RETURNING updated_at INTO v_sec_after_updated_at;

  INSERT INTO public.template_merge_history (
    canonical_template_id,
    merged_template_id,
    canonical_template_title,
    merged_template_title,
    merged_template_snapshot,
    moved_references,
    merged_by,
    merge_reason
  ) VALUES (
    p_primary_template_id,
    p_secondary_template_id,
    v_pri.title,
    v_sec.title,
    to_jsonb(v_sec),
    jsonb_build_object(
      'copy_ids', to_jsonb(v_copy_ids),
      'comment_ids', to_jsonb(v_comment_ids),
      'secondary_favourite_users', to_jsonb(v_sec_fav_users),
      'inserted_favourite_users', to_jsonb(v_ins_fav_users),
      'secondary_like_users', to_jsonb(v_sec_like_users),
      'inserted_like_users', to_jsonb(v_ins_like_users),
      'secondary_votes', v_sec_votes,
      'inserted_vote_users', to_jsonb(v_ins_vote_users),
      'canonical_before', jsonb_build_object(
        'tags', to_jsonb(COALESCE(v_pri.tags, '{}'::text[])),
        'preview_url', COALESCE(v_pri.preview_url, ''),
        'use_count', COALESCE(v_pri.use_count, 0),
        'added_use_count', COALESCE(v_sec.use_count, 0)
      ),
      'canonical_after_updated_at', v_pri_after_updated_at,
      'secondary_after_updated_at', v_sec_after_updated_at
    ),
    v_uid,
    COALESCE(TRIM(p_reason), '')
  )
  RETURNING id INTO v_merge_id;

  INSERT INTO public.activity_logs (actor_id, action, resource_type, resource_id, summary, metadata)
  VALUES (
    v_uid,
    'template_duplicate_merged',
    'template',
    p_primary_template_id,
    format('Merged template "%s" into "%s".', v_sec.title, v_pri.title),
    jsonb_build_object('merge_id', v_merge_id, 'canonical_template_id', p_primary_template_id, 'merged_template_id', p_secondary_template_id)
  );

  RETURN v_merge_id;
END;
$$;
ALTER FUNCTION public.admin_merge_duplicate_templates(UUID, UUID, TEXT) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.admin_merge_duplicate_templates(UUID, UUID, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_merge_duplicate_templates(UUID, UUID, TEXT) TO authenticated;

CREATE OR REPLACE FUNCTION public.admin_restore_merged_template(p_merge_id UUID)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_owner_id UUID;
  v_hist public.template_merge_history%ROWTYPE;
  v_pri public.templates%ROWTYPE;
  v_sec public.templates%ROWTYPE;
  v_first_id UUID;
  v_second_id UUID;
  v_snap JSONB;
  v_refs JSONB;
  v_copy_ids UUID[];
  v_comment_ids UUID[];
  v_sec_fav_users UUID[];
  v_ins_fav_users UUID[];
  v_sec_like_users UUID[];
  v_ins_like_users UUID[];
  v_ins_vote_users UUID[];
  v_added_use INT := 0;
  v_canon_unchanged BOOLEAN := FALSE;
BEGIN
  IF v_uid IS NULL OR NOT public.is_super_admin(v_uid) OR public.is_user_suspended(v_uid) THEN
    RAISE EXCEPTION 'Active Owner or Superadmin authorization required.';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('lc_tpl_restore:' || p_merge_id::text));
  SELECT * INTO v_hist FROM public.template_merge_history WHERE id = p_merge_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Template merge history entry not found.';
  END IF;
  IF v_hist.merge_status <> 'merged' THEN
    RAISE EXCEPTION 'This template merge entry has already been reverted.';
  END IF;

  v_first_id := LEAST(v_hist.canonical_template_id, v_hist.merged_template_id);
  v_second_id := GREATEST(v_hist.canonical_template_id, v_hist.merged_template_id);
  PERFORM pg_advisory_xact_lock(hashtext('lc_tpl_merge:' || v_first_id::text || ':' || v_second_id::text));
  PERFORM 1 FROM public.templates WHERE id = v_first_id FOR UPDATE;
  PERFORM 1 FROM public.templates WHERE id = v_second_id FOR UPDATE;

  SELECT owner_user_id INTO v_owner_id FROM public.platform_owner LIMIT 1;
  SELECT * INTO v_pri FROM public.templates WHERE id = v_hist.canonical_template_id;
  SELECT * INTO v_sec FROM public.templates WHERE id = v_hist.merged_template_id;

  IF v_sec.id IS NULL OR v_pri.id IS NULL THEN
    RAISE EXCEPTION 'Canonical or merged template record no longer exists.';
  END IF;
  IF (v_sec.creator_id = v_owner_id OR v_pri.creator_id = v_owner_id) AND NOT public.is_platform_owner(v_uid) THEN
    RAISE EXCEPTION 'Only the permanent Owner may restore merges involving Owner-managed templates.';
  END IF;
  IF v_sec.merged_into_template_id IS DISTINCT FROM v_hist.canonical_template_id
     OR v_sec.moderation_status <> 'removed' THEN
    RAISE EXCEPTION 'Cannot restore: archived template status was changed after the merge.';
  END IF;

  v_snap := v_hist.merged_template_snapshot;
  v_refs := COALESCE(v_hist.moved_references, '{}'::jsonb);

  -- Refuse to overwrite if archived template was edited after the merge timestamp
  IF NULLIF(v_refs->>'secondary_after_updated_at', '') IS NOT NULL
     AND v_sec.updated_at IS DISTINCT FROM (v_refs->>'secondary_after_updated_at')::timestamptz THEN
    RAISE EXCEPTION 'Cannot restore automatically: the archived template was edited after merge.';
  END IF;

  v_canon_unchanged := (
    NULLIF(v_refs->>'canonical_after_updated_at', '') IS NOT NULL
    AND v_pri.updated_at IS NOT DISTINCT FROM (v_refs->>'canonical_after_updated_at')::timestamptz
  );
  v_added_use := GREATEST(0, COALESCE((v_refs->'canonical_before'->>'added_use_count')::int, COALESCE((v_snap->>'use_count')::int, 0)));

  -- Restore archived template state accurately without clobbering creator/content columns
  UPDATE public.templates
  SET is_public = COALESCE((v_snap->>'is_public')::boolean, TRUE),
      is_featured = COALESCE((v_snap->>'is_featured')::boolean, FALSE),
      is_platform_approved = COALESCE((v_snap->>'is_platform_approved')::boolean, FALSE),
      approved_by = NULLIF(v_snap->>'approved_by', '')::uuid,
      approved_at = NULLIF(v_snap->>'approved_at', '')::timestamptz,
      moderated_by = NULLIF(v_snap->>'moderated_by', '')::uuid,
      moderated_at = NULLIF(v_snap->>'moderated_at', '')::timestamptz,
      moderation_status = COALESCE(NULLIF(v_snap->>'moderation_status', ''), 'published'),
      merged_into_template_id = NULL,
      moderation_note = COALESCE(v_snap->>'moderation_note', ''),
      updated_at = NOW()
  WHERE id = v_hist.merged_template_id;

  -- Deduct merged duplicate use_count cleanly; only revert canonical tags/preview if canonical had no subsequent edits
  UPDATE public.templates
  SET use_count = GREATEST(0, COALESCE(use_count, 0) - v_added_use),
      tags = CASE
        WHEN v_canon_unchanged AND jsonb_typeof(v_refs->'canonical_before'->'tags') = 'array'
        THEN COALESCE(ARRAY(SELECT jsonb_array_elements_text(v_refs->'canonical_before'->'tags')), tags)
        ELSE tags
      END,
      preview_url = CASE
        WHEN v_canon_unchanged AND v_refs->'canonical_before' ? 'preview_url'
        THEN COALESCE(v_refs->'canonical_before'->>'preview_url', '')
        ELSE preview_url
      END,
      updated_at = NOW()
  WHERE id = v_hist.canonical_template_id;

  -- Restore moved template_copies & comments
  SELECT COALESCE(array_agg(x::uuid), '{}'::uuid[]) INTO v_copy_ids
  FROM jsonb_array_elements_text(COALESCE(v_refs->'copy_ids', '[]'::jsonb)) AS t(x);
  IF array_length(v_copy_ids, 1) > 0 THEN
    UPDATE public.template_copies SET template_id = v_hist.merged_template_id WHERE id = ANY(v_copy_ids);
  END IF;

  SELECT COALESCE(array_agg(x::uuid), '{}'::uuid[]) INTO v_comment_ids
  FROM jsonb_array_elements_text(COALESCE(v_refs->'comment_ids', '[]'::jsonb)) AS t(x);
  IF array_length(v_comment_ids, 1) > 0 THEN
    UPDATE public.comments SET resource_id = v_hist.merged_template_id WHERE id = ANY(v_comment_ids);
  END IF;

  -- Restore favourites, likes & votes onto the restored template and cleanly remove only merge-added duplicates from canonical
  SELECT COALESCE(array_agg(x::uuid), '{}'::uuid[]) INTO v_sec_fav_users
  FROM jsonb_array_elements_text(COALESCE(v_refs->'secondary_favourite_users', '[]'::jsonb)) AS t(x);
  IF array_length(v_sec_fav_users, 1) > 0 THEN
    INSERT INTO public.template_favourites (user_id, template_id)
    SELECT u_id, v_hist.merged_template_id FROM unnest(v_sec_fav_users) AS t(u_id)
    JOIN public.profiles p ON p.id = u_id
    ON CONFLICT (user_id, template_id) DO NOTHING;
  END IF;
  SELECT COALESCE(array_agg(x::uuid), '{}'::uuid[]) INTO v_ins_fav_users
  FROM jsonb_array_elements_text(COALESCE(v_refs->'inserted_favourite_users', '[]'::jsonb)) AS t(x);
  IF array_length(v_ins_fav_users, 1) > 0 THEN
    DELETE FROM public.template_favourites
    WHERE template_id = v_hist.canonical_template_id AND user_id = ANY(v_ins_fav_users);
  END IF;

  SELECT COALESCE(array_agg(x::uuid), '{}'::uuid[]) INTO v_sec_like_users
  FROM jsonb_array_elements_text(COALESCE(v_refs->'secondary_like_users', '[]'::jsonb)) AS t(x);
  IF array_length(v_sec_like_users, 1) > 0 THEN
    INSERT INTO public.content_likes (user_id, content_type, content_id)
    SELECT u_id, 'template', v_hist.merged_template_id FROM unnest(v_sec_like_users) AS t(u_id)
    JOIN public.profiles p ON p.id = u_id
    ON CONFLICT (user_id, content_type, content_id) DO NOTHING;
  END IF;
  SELECT COALESCE(array_agg(x::uuid), '{}'::uuid[]) INTO v_ins_like_users
  FROM jsonb_array_elements_text(COALESCE(v_refs->'inserted_like_users', '[]'::jsonb)) AS t(x);
  IF array_length(v_ins_like_users, 1) > 0 THEN
    DELETE FROM public.content_likes
    WHERE content_type = 'template' AND content_id = v_hist.canonical_template_id AND user_id = ANY(v_ins_like_users);
  END IF;

  IF jsonb_typeof(v_refs->'secondary_votes') = 'array' AND jsonb_array_length(v_refs->'secondary_votes') > 0 THEN
    INSERT INTO public.content_votes (user_id, content_type, content_id, vote_value)
    SELECT (item->>'user_id')::uuid, 'template', v_hist.merged_template_id, (item->>'vote_value')::smallint
    FROM jsonb_array_elements(v_refs->'secondary_votes') AS t(item)
    JOIN public.profiles p ON p.id = (item->>'user_id')::uuid
    ON CONFLICT (user_id, content_type, content_id) DO NOTHING;
  END IF;
  SELECT COALESCE(array_agg(x::uuid), '{}'::uuid[]) INTO v_ins_vote_users
  FROM jsonb_array_elements_text(COALESCE(v_refs->'inserted_vote_users', '[]'::jsonb)) AS t(x);
  IF array_length(v_ins_vote_users, 1) > 0 THEN
    DELETE FROM public.content_votes
    WHERE content_type = 'template' AND content_id = v_hist.canonical_template_id AND user_id = ANY(v_ins_vote_users);
  END IF;

  UPDATE public.template_merge_history
  SET merge_status = 'reverted',
      reverted_by = v_uid,
      reverted_at = NOW()
  WHERE id = p_merge_id;

  INSERT INTO public.activity_logs (actor_id, action, resource_type, resource_id, summary, metadata)
  VALUES (
    v_uid,
    'template_duplicate_merge_reverted',
    'template',
    v_hist.merged_template_id,
    format('Restored previously merged template "%s".', v_hist.merged_template_title),
    jsonb_build_object('merge_id', p_merge_id, 'restored_template_id', v_hist.merged_template_id)
  );
END;
$$;
ALTER FUNCTION public.admin_restore_merged_template(UUID) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.admin_restore_merged_template(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_restore_merged_template(UUID) TO authenticated;

-- 6. Top-9 Curated Creator Showcase Preferences on public.profiles
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS showcase_song_ids UUID[] NOT NULL DEFAULT '{}'::uuid[],
  ADD COLUMN IF NOT EXISTS showcase_presentation_ids UUID[] NOT NULL DEFAULT '{}'::uuid[];

DO $$
BEGIN
  ALTER TABLE public.profiles DROP CONSTRAINT IF EXISTS profiles_showcase_song_max_9;
  ALTER TABLE public.profiles
    ADD CONSTRAINT profiles_showcase_song_max_9 CHECK (COALESCE(array_length(showcase_song_ids, 1), 0) <= 9);
  ALTER TABLE public.profiles DROP CONSTRAINT IF EXISTS profiles_showcase_pres_max_9;
  ALTER TABLE public.profiles
    ADD CONSTRAINT profiles_showcase_pres_max_9 CHECK (COALESCE(array_length(showcase_presentation_ids, 1), 0) <= 9);
END $$;

CREATE INDEX IF NOT EXISTS idx_profiles_showcase_song_ids
  ON public.profiles USING GIN (showcase_song_ids);
CREATE INDEX IF NOT EXISTS idx_profiles_showcase_pres_ids
  ON public.profiles USING GIN (showcase_presentation_ids);

-- Preserve Migration 010/022 least-privilege column ACLs on public.profiles
GRANT INSERT (
  showcase_song_ids,
  showcase_presentation_ids
) ON TABLE public.profiles TO authenticated;
GRANT UPDATE (
  showcase_song_ids,
  showcase_presentation_ids
) ON TABLE public.profiles TO authenticated;

-- Server-side trigger enforcing showcase ownership, publication/visibility, deduplication, and non-suspended status
CREATE OR REPLACE FUNCTION public.validate_profile_showcase_refs()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_dedup_songs UUID[];
  v_dedup_pres UUID[];
  v_invalid_song UUID;
  v_invalid_pres UUID;
BEGIN
  IF TG_OP = 'UPDATE'
     AND NEW.showcase_song_ids IS NOT DISTINCT FROM OLD.showcase_song_ids
     AND NEW.showcase_presentation_ids IS NOT DISTINCT FROM OLD.showcase_presentation_ids THEN
    RETURN NEW;
  END IF;

  -- DBA/cleanup maintenance triggers bypass client validation when auth.uid() is NULL and trusted session
  IF v_uid IS NULL AND (current_user IN ('postgres', 'supabase_admin', 'service_role')) THEN
    RETURN NEW;
  END IF;

  IF v_uid IS NULL OR public.is_user_suspended(v_uid) THEN
    RAISE EXCEPTION 'Active non-suspended session required to update profile showcase.';
  END IF;

  -- Preserve exact curated order while eliminating duplicates
  SELECT COALESCE(
    ARRAY(
      SELECT x
      FROM unnest(COALESCE(NEW.showcase_song_ids, '{}'::uuid[])) WITH ORDINALITY AS t(x, pos)
      GROUP BY x
      ORDER BY MIN(pos)
    ),
    '{}'::uuid[]
  ) INTO v_dedup_songs;

  SELECT COALESCE(
    ARRAY(
      SELECT x
      FROM unnest(COALESCE(NEW.showcase_presentation_ids, '{}'::uuid[])) WITH ORDINALITY AS t(x, pos)
      GROUP BY x
      ORDER BY MIN(pos)
    ),
    '{}'::uuid[]
  ) INTO v_dedup_pres;

  IF COALESCE(array_length(v_dedup_songs, 1), 0) > 9 THEN
    RAISE EXCEPTION 'Profile showcase supports at most 9 songs.';
  END IF;
  IF COALESCE(array_length(v_dedup_pres, 1), 0) > 9 THEN
    RAISE EXCEPTION 'Profile showcase supports at most 9 presentations.';
  END IF;

  SELECT u.x INTO v_invalid_song
  FROM unnest(v_dedup_songs) AS u(x)
  WHERE NOT EXISTS (
    SELECT 1 FROM public.songs s
    WHERE s.id = u.x
      AND s.created_by = NEW.id
      AND s.is_public = TRUE
      AND COALESCE(s.moderation_status, 'published') = 'published'
      AND s.merged_into_song_id IS NULL
  )
  LIMIT 1;
  IF v_invalid_song IS NOT NULL THEN
    RAISE EXCEPTION 'Showcase songs must be your own published public songs.';
  END IF;

  SELECT u.x INTO v_invalid_pres
  FROM unnest(v_dedup_pres) AS u(x)
  WHERE NOT EXISTS (
    SELECT 1 FROM public.presentations pr
    WHERE pr.id = u.x
      AND pr.created_by = NEW.id
      AND pr.is_public = TRUE
      AND COALESCE(pr.publication_status, 'published') = 'published'
  )
  LIMIT 1;
  IF v_invalid_pres IS NOT NULL THEN
    RAISE EXCEPTION 'Showcase presentations must be your own published public presentations.';
  END IF;

  NEW.showcase_song_ids := v_dedup_songs;
  NEW.showcase_presentation_ids := v_dedup_pres;
  RETURN NEW;
END;
$$;
ALTER FUNCTION public.validate_profile_showcase_refs() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.validate_profile_showcase_refs() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_validate_profile_showcase_refs ON public.profiles;
CREATE TRIGGER trg_validate_profile_showcase_refs
  BEFORE INSERT OR UPDATE OF showcase_song_ids, showcase_presentation_ids ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.validate_profile_showcase_refs();

-- Automatically prune invalid/unpublished/deleted showcase IDs when songs or presentations change
CREATE OR REPLACE FUNCTION public.cleanup_showcase_on_song_change()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'DELETE'
     OR NEW.is_public IS DISTINCT FROM TRUE
     OR COALESCE(NEW.moderation_status, 'published') <> 'published'
     OR NEW.merged_into_song_id IS NOT NULL THEN
    UPDATE public.profiles
    SET showcase_song_ids = array_remove(showcase_song_ids, OLD.id)
    WHERE showcase_song_ids @> ARRAY[OLD.id];
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;
ALTER FUNCTION public.cleanup_showcase_on_song_change() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.cleanup_showcase_on_song_change() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_cleanup_showcase_on_song_change ON public.songs;
CREATE TRIGGER trg_cleanup_showcase_on_song_change
  AFTER UPDATE OF is_public, moderation_status, merged_into_song_id OR DELETE ON public.songs
  FOR EACH ROW EXECUTE FUNCTION public.cleanup_showcase_on_song_change();

CREATE OR REPLACE FUNCTION public.cleanup_showcase_on_presentation_change()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'DELETE'
     OR NEW.is_public IS DISTINCT FROM TRUE
     OR COALESCE(NEW.publication_status, 'published') <> 'published' THEN
    UPDATE public.profiles
    SET showcase_presentation_ids = array_remove(showcase_presentation_ids, OLD.id)
    WHERE showcase_presentation_ids @> ARRAY[OLD.id];
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;
ALTER FUNCTION public.cleanup_showcase_on_presentation_change() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.cleanup_showcase_on_presentation_change() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_cleanup_showcase_on_presentation_change ON public.presentations;
CREATE TRIGGER trg_cleanup_showcase_on_presentation_change
  AFTER UPDATE OF is_public, publication_status OR DELETE ON public.presentations
  FOR EACH ROW EXECUTE FUNCTION public.cleanup_showcase_on_presentation_change();

-- Anonymous & authenticated public showcase lookup RPC (never leaks private/removed/unowned items; preserves exact order)
CREATE OR REPLACE FUNCTION public.get_public_creator_showcase(p_user_id UUID)
RETURNS JSONB
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT COALESCE(
    (
      SELECT jsonb_build_object(
        'showcase_song_ids', COALESCE((
          SELECT jsonb_agg(u.song_id ORDER BY u.pos)
          FROM unnest(p.showcase_song_ids) WITH ORDINALITY AS u(song_id, pos)
          JOIN public.songs s ON s.id = u.song_id
          WHERE s.created_by = p.id
            AND s.is_public = TRUE
            AND COALESCE(s.moderation_status, 'published') = 'published'
            AND s.merged_into_song_id IS NULL
        ), '[]'::jsonb),
        'showcase_presentation_ids', COALESCE((
          SELECT jsonb_agg(u.pres_id ORDER BY u.pos)
          FROM unnest(p.showcase_presentation_ids) WITH ORDINALITY AS u(pres_id, pos)
          JOIN public.presentations pr ON pr.id = u.pres_id
          WHERE pr.created_by = p.id
            AND pr.is_public = TRUE
            AND COALESCE(pr.publication_status, 'published') = 'published'
        ), '[]'::jsonb)
      )
      FROM public.profiles p
      WHERE p.id = p_user_id
        AND p.is_public = TRUE
        AND p.account_status = 'active'
      LIMIT 1
    ),
    jsonb_build_object(
      'showcase_song_ids', '[]'::jsonb,
      'showcase_presentation_ids', '[]'::jsonb
    )
  );
$$;
ALTER FUNCTION public.get_public_creator_showcase(UUID) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.get_public_creator_showcase(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_public_creator_showcase(UUID) TO anon, authenticated;

COMMIT;
