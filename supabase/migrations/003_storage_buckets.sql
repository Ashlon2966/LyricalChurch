-- LyricalChurch Supabase Storage Buckets & Policies
-- Buckets: avatars (public), media-assets (private, RLS-protected), user-fonts (public read, user-scoped write)

INSERT INTO storage.buckets (id, name, public)
VALUES
  ('avatars', 'avatars', true),
  ('media-assets', 'media-assets', false),
  ('user-fonts', 'user-fonts', true)
ON CONFLICT (id) DO NOTHING;

-- Avatars policies
DROP POLICY IF EXISTS "Avatar images are publicly accessible" ON storage.objects;
CREATE POLICY "Avatar images are publicly accessible"
  ON storage.objects FOR SELECT
  USING (bucket_id = 'avatars');

DROP POLICY IF EXISTS "Users upload own avatar" ON storage.objects;
CREATE POLICY "Users upload own avatar"
  ON storage.objects FOR INSERT
  TO authenticated
  WITH CHECK (bucket_id = 'avatars' AND (storage.foldername(name))[1] = auth.uid()::text);

DROP POLICY IF EXISTS "Users update own avatar" ON storage.objects;
CREATE POLICY "Users update own avatar"
  ON storage.objects FOR UPDATE
  TO authenticated
  USING (bucket_id = 'avatars' AND (storage.foldername(name))[1] = auth.uid()::text);

DROP POLICY IF EXISTS "Users delete own avatar" ON storage.objects;
CREATE POLICY "Users delete own avatar"
  ON storage.objects FOR DELETE
  TO authenticated
  USING (bucket_id = 'avatars' AND (storage.foldername(name))[1] = auth.uid()::text);

-- Media assets policies (folder structure: <user_id>/... or workspace/<workspace_id>/...)
DROP POLICY IF EXISTS "Authenticated users read own or workspace media files" ON storage.objects;
CREATE POLICY "Authenticated users read own or workspace media files"
  ON storage.objects FOR SELECT
  TO authenticated
  USING (
    bucket_id = 'media-assets'
    AND (
      (storage.foldername(name))[1] = auth.uid()::text
      OR (
        CASE
          WHEN (storage.foldername(name))[1] = 'workspace'
            AND (storage.foldername(name))[2] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
          THEN public.is_workspace_member(((storage.foldername(name))[2])::uuid)
          ELSE FALSE
        END
      )
    )
  );

DROP POLICY IF EXISTS "Authenticated users upload own or workspace media files" ON storage.objects;
CREATE POLICY "Authenticated users upload own or workspace media files"
  ON storage.objects FOR INSERT
  TO authenticated
  WITH CHECK (
    bucket_id = 'media-assets'
    AND (
      (storage.foldername(name))[1] = auth.uid()::text
      OR (
        CASE
          WHEN (storage.foldername(name))[1] = 'workspace'
            AND (storage.foldername(name))[2] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
          THEN public.is_workspace_member(((storage.foldername(name))[2])::uuid, ARRAY['owner','admin','editor'])
          ELSE FALSE
        END
      )
    )
  );

DROP POLICY IF EXISTS "Authenticated users delete own media files" ON storage.objects;
CREATE POLICY "Authenticated users delete own media files"
  ON storage.objects FOR DELETE
  TO authenticated
  USING (
    bucket_id = 'media-assets'
    AND (storage.foldername(name))[1] = auth.uid()::text
  );

-- User fonts policies
DROP POLICY IF EXISTS "User fonts are readable" ON storage.objects;
CREATE POLICY "User fonts are readable"
  ON storage.objects FOR SELECT
  USING (bucket_id = 'user-fonts');

DROP POLICY IF EXISTS "Users upload own fonts" ON storage.objects;
CREATE POLICY "Users upload own fonts"
  ON storage.objects FOR INSERT
  TO authenticated
  WITH CHECK (bucket_id = 'user-fonts' AND (storage.foldername(name))[1] = auth.uid()::text);

DROP POLICY IF EXISTS "Users delete own fonts" ON storage.objects;
CREATE POLICY "Users delete own fonts"
  ON storage.objects FOR DELETE
  TO authenticated
  USING (bucket_id = 'user-fonts' AND (storage.foldername(name))[1] = auth.uid()::text);
