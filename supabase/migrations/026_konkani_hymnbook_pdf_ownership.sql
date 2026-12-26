-- ============================================================================
-- Migration 026 (UNAPPLIED LOCAL DRAFT FOR REVIEW):
-- Owner-Exclusive Konkani Hymnbook PDF Ownership & Storage Governance
-- Binds `holy_books/Hymns_with_translation.pdf` and `holy_books/hymns_with_translation2.pdf`
-- strictly to the permanent platform Owner (`platform_owner.owner_user_id` / @ashlon-braganca).
-- Preserves all Phase 1-4 migrations (001-025).
-- ============================================================================

BEGIN;

-- 1. Private Owner-Controlled Storage Bucket (`owner-documents`)
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'owner-documents',
  'owner-documents',
  false,
  52428800, -- 50 MB max PDF
  ARRAY['application/pdf']
)
ON CONFLICT (id) DO UPDATE SET
  public = EXCLUDED.public,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

CREATE TABLE IF NOT EXISTS public.platform_library_documents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  slug TEXT UNIQUE NOT NULL,
  title TEXT NOT NULL,
  language TEXT NOT NULL DEFAULT 'Konkani',
  category TEXT NOT NULL DEFAULT 'hymnbook',
  description TEXT NOT NULL DEFAULT '',
  local_asset_path TEXT NOT NULL DEFAULT '',
  owner_user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  owner_handle TEXT NOT NULL DEFAULT 'ashlon-braganca',
  file_name TEXT NOT NULL DEFAULT '',
  file_size_bytes BIGINT NOT NULL DEFAULT 0,
  storage_bucket TEXT NOT NULL DEFAULT 'owner-documents',
  storage_path TEXT NOT NULL DEFAULT '',
  is_published BOOLEAN NOT NULL DEFAULT FALSE,
  allow_authenticated_read BOOLEAN NOT NULL DEFAULT FALSE,
  licensing_note TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

DROP TRIGGER IF EXISTS trg_platform_library_documents_updated_at ON public.platform_library_documents;
CREATE TRIGGER trg_platform_library_documents_updated_at
  BEFORE UPDATE ON public.platform_library_documents
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- Strict Owner-only protection trigger (SECURITY INVOKER): prevents non-Owners (including Admins/Superadmins)
-- from reassigning ownership, modifying, or deleting Owner-managed hymnbook PDFs.
CREATE OR REPLACE FUNCTION public.protect_owner_library_documents()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_owner_id UUID;
  v_jwt_role TEXT := COALESCE(current_setting('request.jwt.claim.role', TRUE), '');
  v_trusted_db BOOLEAN := (session_user IN ('postgres', 'supabase_admin') AND auth.uid() IS NULL AND v_jwt_role = '');
BEGIN
  SELECT owner_user_id INTO v_owner_id FROM public.platform_owner LIMIT 1;

  IF NOT (public.is_platform_owner(auth.uid()) OR v_trusted_db) THEN
    RAISE EXCEPTION 'Only the permanent Owner may modify or remove Owner-managed hymnbook PDFs.';
  END IF;

  IF TG_OP IN ('INSERT', 'UPDATE') AND NEW.owner_user_id IS DISTINCT FROM v_owner_id THEN
    RAISE EXCEPTION 'Owner library documents must remain bound to the permanent platform Owner UUID.';
  END IF;

  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$;
ALTER FUNCTION public.protect_owner_library_documents() OWNER TO postgres;

DROP TRIGGER IF EXISTS trg_protect_owner_library_documents ON public.platform_library_documents;
CREATE TRIGGER trg_protect_owner_library_documents
  BEFORE INSERT OR UPDATE OR DELETE ON public.platform_library_documents
  FOR EACH ROW EXECUTE FUNCTION public.protect_owner_library_documents();

ALTER TABLE public.platform_library_documents ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Owner or permitted users view library documents" ON public.platform_library_documents;
CREATE POLICY "Owner or permitted users view library documents" ON public.platform_library_documents
  FOR SELECT TO authenticated
  USING (
    public.is_platform_owner(auth.uid())
    OR (is_published = TRUE AND allow_authenticated_read = TRUE)
  );

DROP POLICY IF EXISTS "Permanent Owner manages library documents" ON public.platform_library_documents;
CREATE POLICY "Permanent Owner manages library documents" ON public.platform_library_documents
  FOR ALL TO authenticated
  USING (public.is_platform_owner(auth.uid()))
  WITH CHECK (public.is_platform_owner(auth.uid()));

GRANT SELECT, INSERT, UPDATE, DELETE ON public.platform_library_documents TO authenticated;

-- Storage Policies for `owner-documents` bucket
DROP POLICY IF EXISTS "Owner or approved readers access owner documents" ON storage.objects;
CREATE POLICY "Owner or approved readers access owner documents"
  ON storage.objects FOR SELECT
  TO authenticated
  USING (
    bucket_id = 'owner-documents'
    AND (
      public.is_platform_owner(auth.uid())
      OR EXISTS (
        SELECT 1
        FROM public.platform_library_documents pld
        WHERE pld.storage_bucket = 'owner-documents'
          AND pld.storage_path = name
          AND pld.is_published = TRUE
          AND pld.allow_authenticated_read = TRUE
      )
    )
  );

DROP POLICY IF EXISTS "Permanent Owner uploads owner documents" ON storage.objects;
CREATE POLICY "Permanent Owner uploads owner documents"
  ON storage.objects FOR INSERT
  TO authenticated
  WITH CHECK (
    bucket_id = 'owner-documents'
    AND public.is_platform_owner(auth.uid())
  );

DROP POLICY IF EXISTS "Permanent Owner updates owner documents" ON storage.objects;
CREATE POLICY "Permanent Owner updates owner documents"
  ON storage.objects FOR UPDATE
  TO authenticated
  USING (
    bucket_id = 'owner-documents'
    AND public.is_platform_owner(auth.uid())
  );

DROP POLICY IF EXISTS "Permanent Owner deletes owner documents" ON storage.objects;
CREATE POLICY "Permanent Owner deletes owner documents"
  ON storage.objects FOR DELETE
  TO authenticated
  USING (
    bucket_id = 'owner-documents'
    AND public.is_platform_owner(auth.uid())
  );

-- Seed exact governance metadata for the two untracked Konkani Hymnbook PDFs under permanent Owner
INSERT INTO public.platform_library_documents (
  slug,
  title,
  language,
  category,
  description,
  local_asset_path,
  owner_user_id,
  owner_handle,
  file_name,
  file_size_bytes,
  storage_bucket,
  storage_path,
  is_published,
  allow_authenticated_read,
  licensing_note
)
SELECT
  v.slug,
  v.title,
  'Konkani / English',
  'konkani_hymnbook',
  v.description,
  v.local_asset_path,
  po.owner_user_id,
  COALESCE(NULLIF(TRIM(p.username), ''), 'ashlon-braganca'),
  v.file_name,
  v.file_size_bytes,
  'owner-documents',
  v.storage_path,
  FALSE,
  FALSE,
  'Owner-stewarded Konkani hymnbook PDF. Original file preserved in holy_books/; publish only after Owner verification.'
FROM public.platform_owner po
JOIN public.profiles p ON p.id = po.owner_user_id
CROSS JOIN (
  VALUES
    (
      'konkani-hymns-with-translation-1',
      'Konkani Hymns with Translation (Vol. 1)',
      'Curated Konkani worship hymns paired with English translation.',
      'holy_books/Hymns_with_translation.pdf',
      'Hymns_with_translation.pdf',
      893909::bigint,
      'hymnbooks/Hymns_with_translation.pdf'
    ),
    (
      'konkani-hymns-with-translation-2',
      'Konkani Hymns with Translation (Vol. 2)',
      'Second volume of Konkani worship hymns paired with English translation.',
      'holy_books/hymns_with_translation2.pdf',
      'hymns_with_translation2.pdf',
      1050015::bigint,
      'hymnbooks/hymns_with_translation2.pdf'
    )
) AS v(slug, title, description, local_asset_path, file_name, file_size_bytes, storage_path)
ON CONFLICT (slug) DO NOTHING;

COMMIT;
