-- LyricalChurch Supabase Storage Buckets & Policies
-- Buckets: avatars (public), media-assets (authenticated + public read for builtin), user-fonts (authenticated)

INSERT INTO storage.buckets (id, name, public)
VALUES
  ('avatars', 'avatars', true),
  ('media-assets', 'media-assets', false),
  ('user-fonts', 'user-fonts', true)
ON CONFLICT (id) DO NOTHING;

-- Avatars policies
CREATE POLICY "Avatar images are publicly accessible"
  ON storage.objects FOR SELECT
  USING (bucket_id = 'avatars');

CREATE POLICY "Users upload own avatar"
  ON storage.objects FOR INSERT
  TO authenticated
  WITH CHECK (bucket_id = 'avatars' AND (storage.foldername(name))[1] = auth.uid()::text);

CREATE POLICY "Users update own avatar"
  ON storage.objects FOR UPDATE
  TO authenticated
  USING (bucket_id = 'avatars' AND (storage.foldername(name))[1] = auth.uid()::text);

CREATE POLICY "Users delete own avatar"
  ON storage.objects FOR DELETE
  TO authenticated
  USING (bucket_id = 'avatars' AND (storage.foldername(name))[1] = auth.uid()::text);

-- Media assets policies (folder structure: <user_id>/... or workspace/<workspace_id>/...)
CREATE POLICY "Authenticated users read own or workspace media files"
  ON storage.objects FOR SELECT
  TO authenticated
  USING (
    bucket_id = 'media-assets'
    AND (
      (storage.foldername(name))[1] = auth.uid()::text
      OR (
        (storage.foldername(name))[1] = 'workspace'
        AND public.is_workspace_member(((storage.foldername(name))[2])::uuid)
      )
    )
  );

CREATE POLICY "Authenticated users upload own or workspace media files"
  ON storage.objects FOR INSERT
  TO authenticated
  WITH CHECK (
    bucket_id = 'media-assets'
    AND (
      (storage.foldername(name))[1] = auth.uid()::text
      OR (
        (storage.foldername(name))[1] = 'workspace'
        AND public.is_workspace_member(((storage.foldername(name))[2])::uuid, ARRAY['owner','admin','editor'])
      )
    )
  );

CREATE POLICY "Authenticated users delete own media files"
  ON storage.objects FOR DELETE
  TO authenticated
  USING (
    bucket_id = 'media-assets'
    AND (storage.foldername(name))[1] = auth.uid()::text
  );

-- User fonts policies
CREATE POLICY "User fonts are readable"
  ON storage.objects FOR SELECT
  USING (bucket_id = 'user-fonts');

CREATE POLICY "Users upload own fonts"
  ON storage.objects FOR INSERT
  TO authenticated
  WITH CHECK (bucket_id = 'user-fonts' AND (storage.foldername(name))[1] = auth.uid()::text);

CREATE POLICY "Users delete own fonts"
  ON storage.objects FOR DELETE
  TO authenticated
  USING (bucket_id = 'user-fonts' AND (storage.foldername(name))[1] = auth.uid()::text);
