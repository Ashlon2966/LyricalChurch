-- ============================================================================
-- Migration 015: Fix shared platform audit trigger record field access
-- Replaces public.trg_capture_platform_audit() so all 53 audited tables
-- (including public.presentations and tables without actor_id/submitter_type)
-- extract optional metadata safely from JSONB snapshots (`to_jsonb(NEW)` /
-- `to_jsonb(OLD)`) strictly inside the matching TG_OP branch.
--
-- Hardening:
--   - Uses session_user + verified JWT role GUCs (request.jwt.claim.role and
--     request.jwt.claims JSON `role`) rather than SECURITY DEFINER `current_user`
--     when deciding whether to trust supplied `activity_logs.actor_id`.
--   - Safely ignores missing, empty, or malformed optional JWT claim JSON so
--     ordinary writes never fail.
--   - Preserves all 53 existing audit triggers, RLS policies, sanitization,
--     guest suggestion attribution, and user registration attribution.
-- ============================================================================

BEGIN;

CREATE OR REPLACE FUNCTION public.trg_capture_platform_audit()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor_id UUID := auth.uid();
  v_actor_type TEXT;
  v_guest_id TEXT := '';
  v_entity_id TEXT := '';
  v_action TEXT;
  v_source TEXT := 'db_trigger';
  v_raw_old JSONB := '{}'::jsonb;
  v_raw_new JSONB := '{}'::jsonb;
  v_before JSONB := '{}'::jsonb;
  v_after JSONB := '{}'::jsonb;
  v_jwt_role TEXT := '';
  v_jwt_claims_raw TEXT;
  v_jwt_claims_json JSONB;
BEGIN
  IF TG_OP = 'INSERT' THEN
    v_raw_new := to_jsonb(NEW);
    v_after := public.sanitize_audit_payload(v_raw_new, TG_TABLE_NAME);
    v_entity_id := COALESCE(
      v_after->>'id',
      v_after->>'song_id',
      v_after->>'template_id',
      v_after->>'collection_id',
      v_after->>'key',
      v_after->>'slot_number',
      v_after->>'user_id',
      ''
    );
    v_action := TG_TABLE_NAME || '_created';

    -- Accurate attribution when new user registers via handle_new_user trigger (auth.uid() is NULL)
    IF TG_TABLE_NAME = 'profiles' AND v_actor_id IS NULL AND NULLIF(v_raw_new->>'id', '') IS NOT NULL THEN
      v_actor_id := (v_raw_new->>'id')::uuid;
      v_actor_type := 'user';
      v_source := 'user_registration';
    -- Accurate attribution for guest song suggestions on INSERT
    ELSIF TG_TABLE_NAME = 'song_edit_suggestions' AND v_raw_new->>'submitter_type' = 'guest' THEN
      v_actor_type := 'guest';
      v_guest_id := COALESCE(v_raw_new->>'guest_identifier', 'guest');
      v_actor_id := NULL;
      v_source := 'guest_submission';
    -- Attribute trusted service-role or direct DBA SQL activity_logs writes cleanly to responsible actor_id;
    -- never rely on SECURITY DEFINER `current_user` (which is always the function owner `postgres`).
    ELSIF TG_TABLE_NAME = 'activity_logs' AND v_actor_id IS NULL AND NULLIF(v_raw_new->>'actor_id', '') IS NOT NULL THEN
      v_jwt_role := COALESCE(NULLIF(current_setting('request.jwt.claim.role', TRUE), ''), '');
      IF v_jwt_role = '' THEN
        v_jwt_claims_raw := NULLIF(current_setting('request.jwt.claims', TRUE), '');
        IF v_jwt_claims_raw IS NOT NULL THEN
          BEGIN
            v_jwt_claims_json := v_jwt_claims_raw::jsonb;
            IF jsonb_typeof(v_jwt_claims_json) = 'object' THEN
              v_jwt_role := COALESCE(NULLIF(v_jwt_claims_json->>'role', ''), '');
            END IF;
          EXCEPTION WHEN OTHERS THEN
            v_jwt_role := '';
          END;
        END IF;
      END IF;

      IF v_jwt_role = 'service_role'
         OR (session_user IN ('postgres', 'supabase_admin') AND v_jwt_role = '') THEN
        v_actor_id := NULLIF(v_raw_new->>'actor_id', '')::uuid;
        v_source := 'service_role_action';
      END IF;
    END IF;

  ELSIF TG_OP = 'UPDATE' THEN
    v_raw_old := to_jsonb(OLD);
    v_raw_new := to_jsonb(NEW);
    v_before := public.sanitize_audit_payload(v_raw_old, TG_TABLE_NAME);
    v_after := public.sanitize_audit_payload(v_raw_new, TG_TABLE_NAME);
    IF v_before = v_after THEN
      RETURN NEW;
    END IF;
    v_entity_id := COALESCE(
      v_after->>'id',
      v_after->>'song_id',
      v_after->>'template_id',
      v_after->>'collection_id',
      v_after->>'key',
      v_after->>'slot_number',
      v_after->>'user_id',
      ''
    );
    v_action := TG_TABLE_NAME || '_updated';

  ELSE
    v_raw_old := to_jsonb(OLD);
    v_before := public.sanitize_audit_payload(v_raw_old, TG_TABLE_NAME);
    v_entity_id := COALESCE(
      v_before->>'id',
      v_before->>'song_id',
      v_before->>'template_id',
      v_before->>'collection_id',
      v_before->>'key',
      v_before->>'slot_number',
      v_before->>'user_id',
      ''
    );
    v_action := TG_TABLE_NAME || '_deleted';

    -- Accurate attribution for guest song suggestions on system/cleanup DELETE (auth.uid() IS NULL)
    IF TG_TABLE_NAME = 'song_edit_suggestions' AND v_raw_old->>'submitter_type' = 'guest' AND v_actor_id IS NULL THEN
      v_actor_type := 'guest';
      v_guest_id := COALESCE(v_raw_old->>'guest_identifier', 'guest');
      v_source := 'guest_submission';
    END IF;
  END IF;

  IF v_actor_type IS NULL THEN
    v_actor_type := public.resolve_audit_actor_type(v_actor_id);
  END IF;

  INSERT INTO public.platform_audit_logs (
    actor_id, guest_identifier, actor_type, action, entity_table, entity_id,
    before_data, after_data, source_context, status
  )
  VALUES (
    v_actor_id,
    v_guest_id,
    v_actor_type,
    v_action,
    TG_TABLE_NAME,
    v_entity_id,
    v_before,
    v_after,
    v_source,
    'success'
  );

  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;

COMMIT;
