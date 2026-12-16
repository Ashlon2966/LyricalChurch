-- ============================================================================
-- Migration 013: Anon RLS Helper Execution Fix & Comprehensive Suspension Enforcement
-- Run manually in Supabase Dashboard -> SQL Editor (additive & non-destructive).
-- Fixes:
--   1. Grants EXECUTE on SECURITY DEFINER role/suspension helpers to anon + authenticated
--      so public SELECT RLS policies on songs, templates, lyrics, chords work for visitors.
--   2. Enforces NOT public.is_user_suspended(auth.uid()) across all authenticated write
--      operations (comments, workspaces, ministries, folders, media, fonts, presentations,
--      collections, shared_links, invitations, collaboration_sessions, favourites, quotes,
--      service plans, live sessions, and notes) while preserving read access & user data.
-- ============================================================================

-- 1. ENSURE SAFE PUBLIC EXECUTION OF ROLE/SUSPENSION CHECK HELPERS (fixes anon 42501 on songs/templates)
-- Strictly scope parameter evaluation to caller's own auth.uid() so no user or visitor can probe arbitrary UUIDs
-- to discover whether another account is suspended or holds administrative privileges.
CREATE OR REPLACE FUNCTION public.is_user_suspended(uid UUID DEFAULT auth.uid())
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT CASE
    WHEN uid IS NULL OR auth.uid() IS NULL OR uid <> auth.uid() THEN FALSE
    ELSE COALESCE((SELECT p.account_status = 'suspended' FROM public.profiles p WHERE p.id = auth.uid()), FALSE)
  END;
$$;

CREATE OR REPLACE FUNCTION public.is_super_admin(uid UUID DEFAULT auth.uid())
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT CASE
    WHEN uid IS NULL OR auth.uid() IS NULL OR uid <> auth.uid() THEN FALSE
    ELSE EXISTS (
      SELECT 1 FROM public.user_roles ur
      JOIN public.profiles p ON p.id = ur.user_id
      WHERE ur.user_id = auth.uid() AND ur.role = 'super_admin' AND p.account_status = 'active'
    )
  END;
$$;

CREATE OR REPLACE FUNCTION public.is_platform_admin(uid UUID DEFAULT auth.uid())
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT CASE
    WHEN uid IS NULL OR auth.uid() IS NULL OR uid <> auth.uid() THEN FALSE
    ELSE EXISTS (
      SELECT 1 FROM public.user_roles ur
      JOIN public.profiles p ON p.id = ur.user_id
      WHERE ur.user_id = auth.uid() AND ur.role IN ('super_admin', 'admin') AND p.account_status = 'active'
    )
  END;
$$;

CREATE OR REPLACE FUNCTION public.is_platform_moderator(uid UUID DEFAULT auth.uid())
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT CASE
    WHEN uid IS NULL OR auth.uid() IS NULL OR uid <> auth.uid() THEN FALSE
    ELSE EXISTS (
      SELECT 1 FROM public.user_roles ur
      JOIN public.profiles p ON p.id = ur.user_id
      WHERE ur.user_id = auth.uid() AND ur.role IN ('super_admin', 'admin', 'moderator') AND p.account_status = 'active'
    )
  END;
$$;

CREATE OR REPLACE FUNCTION public.is_workspace_member(ws_id UUID, allowed_roles TEXT[] DEFAULT ARRAY['owner','admin','editor','viewer'])
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT CASE
    WHEN ws_id IS NULL OR auth.uid() IS NULL THEN FALSE
    ELSE EXISTS (
      SELECT 1 FROM public.workspace_members wm
      WHERE wm.workspace_id = ws_id
        AND wm.user_id = auth.uid()
        AND wm.role = ANY(allowed_roles)
    )
  END;
$$;

REVOKE ALL ON FUNCTION public.is_user_suspended(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_user_suspended(UUID) TO anon, authenticated;
REVOKE ALL ON FUNCTION public.is_super_admin(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_super_admin(UUID) TO anon, authenticated;
REVOKE ALL ON FUNCTION public.is_platform_admin(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_platform_admin(UUID) TO anon, authenticated;
REVOKE ALL ON FUNCTION public.is_platform_moderator(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_platform_moderator(UUID) TO anon, authenticated;
REVOKE ALL ON FUNCTION public.is_workspace_member(UUID, TEXT[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_workspace_member(UUID, TEXT[]) TO anon, authenticated;

-- 2. COMMENTS & SONG ARTISTS & FAVOURITES SUSPENSION ENFORCEMENT
DROP POLICY IF EXISTS "Authenticated users can add song artists" ON public.song_artists;
CREATE POLICY "Authenticated users can add song artists" ON public.song_artists FOR INSERT
  TO authenticated WITH CHECK (NOT public.is_user_suspended(auth.uid()));

DROP POLICY IF EXISTS "Users manage own song favourites" ON public.song_favourites;
CREATE POLICY "Users manage own song favourites" ON public.song_favourites FOR ALL
  TO authenticated
  USING (user_id = auth.uid() AND NOT public.is_user_suspended(auth.uid()))
  WITH CHECK (user_id = auth.uid() AND NOT public.is_user_suspended(auth.uid()));

DROP POLICY IF EXISTS "Users view own song favourites" ON public.song_favourites;
CREATE POLICY "Users view own song favourites" ON public.song_favourites FOR SELECT
  TO authenticated
  USING (user_id = auth.uid());

DROP POLICY IF EXISTS "Authenticated users post comments" ON public.comments;
CREATE POLICY "Authenticated users post comments" ON public.comments FOR INSERT
  TO authenticated
  WITH CHECK (author_id = auth.uid() AND NOT public.is_user_suspended(auth.uid()));

DROP POLICY IF EXISTS "Authors edit or resolve own comments" ON public.comments;
CREATE POLICY "Authors edit or resolve own comments" ON public.comments FOR UPDATE
  TO authenticated
  USING (
    public.is_platform_moderator(auth.uid())
    OR (author_id = auth.uid() AND NOT public.is_user_suspended(auth.uid()))
  )
  WITH CHECK (
    public.is_platform_moderator(auth.uid())
    OR (author_id = auth.uid() AND NOT public.is_user_suspended(auth.uid()))
  );

-- 3. WORKSPACES, MEMBERS, MINISTRIES, FOLDERS, MEDIA & USER FONTS
DROP POLICY IF EXISTS "Users create workspaces" ON public.workspaces;
CREATE POLICY "Users create workspaces" ON public.workspaces FOR INSERT
  TO authenticated
  WITH CHECK (owner_id = auth.uid() AND NOT public.is_user_suspended(auth.uid()));

DROP POLICY IF EXISTS "Workspace owners and admins update workspace" ON public.workspaces;
CREATE POLICY "Workspace owners and admins update workspace" ON public.workspaces FOR UPDATE
  TO authenticated
  USING (
    NOT public.is_user_suspended(auth.uid())
    AND (owner_id = auth.uid() OR public.is_workspace_member(id, ARRAY['owner','admin']))
  )
  WITH CHECK (
    NOT public.is_user_suspended(auth.uid())
    AND (owner_id = auth.uid() OR public.is_workspace_member(id, ARRAY['owner','admin']))
  );

DROP POLICY IF EXISTS "Workspace owners delete workspace" ON public.workspaces;
CREATE POLICY "Workspace owners delete workspace" ON public.workspaces FOR DELETE
  TO authenticated
  USING (owner_id = auth.uid() AND NOT public.is_user_suspended(auth.uid()));

DROP POLICY IF EXISTS "Workspace admins manage members" ON public.workspace_members;
CREATE POLICY "Workspace admins manage members" ON public.workspace_members FOR ALL
  TO authenticated
  USING (NOT public.is_user_suspended(auth.uid()) AND public.is_workspace_member(workspace_id, ARRAY['owner','admin']))
  WITH CHECK (NOT public.is_user_suspended(auth.uid()) AND public.is_workspace_member(workspace_id, ARRAY['owner','admin']));

DROP POLICY IF EXISTS "Workspace editors manage ministries" ON public.ministries;
CREATE POLICY "Workspace editors manage ministries" ON public.ministries FOR ALL
  TO authenticated
  USING (NOT public.is_user_suspended(auth.uid()) AND public.is_workspace_member(workspace_id, ARRAY['owner','admin','editor']))
  WITH CHECK (NOT public.is_user_suspended(auth.uid()) AND public.is_workspace_member(workspace_id, ARRAY['owner','admin','editor']));

DROP POLICY IF EXISTS "Workspace admins manage ministry members" ON public.ministry_members;
CREATE POLICY "Workspace admins manage ministry members" ON public.ministry_members FOR ALL
  TO authenticated
  USING (
    NOT public.is_user_suspended(auth.uid())
    AND EXISTS (SELECT 1 FROM public.ministries m WHERE m.id = ministry_members.ministry_id AND public.is_workspace_member(m.workspace_id, ARRAY['owner','admin','editor']))
  )
  WITH CHECK (
    NOT public.is_user_suspended(auth.uid())
    AND EXISTS (SELECT 1 FROM public.ministries m WHERE m.id = ministry_members.ministry_id AND public.is_workspace_member(m.workspace_id, ARRAY['owner','admin','editor']))
  );

DROP POLICY IF EXISTS "Workspace members manage folders" ON public.workspace_folders;
DROP POLICY IF EXISTS "Workspace members view folders" ON public.workspace_folders;
CREATE POLICY "Workspace members view folders" ON public.workspace_folders FOR SELECT
  TO authenticated USING (public.is_workspace_member(workspace_id));
CREATE POLICY "Workspace editors write folders" ON public.workspace_folders FOR ALL
  TO authenticated
  USING (NOT public.is_user_suspended(auth.uid()) AND public.is_workspace_member(workspace_id, ARRAY['owner','admin','editor']))
  WITH CHECK (NOT public.is_user_suspended(auth.uid()) AND public.is_workspace_member(workspace_id, ARRAY['owner','admin','editor']));

DROP POLICY IF EXISTS "Authenticated users manage own or workspace media" ON public.media_assets;
CREATE POLICY "Authenticated users manage own or workspace media" ON public.media_assets FOR ALL
  TO authenticated
  USING (
    NOT public.is_user_suspended(auth.uid())
    AND (owner_id = auth.uid() OR (workspace_id IS NOT NULL AND public.is_workspace_member(workspace_id, ARRAY['owner','admin','editor'])))
  )
  WITH CHECK (
    NOT public.is_user_suspended(auth.uid())
    AND (owner_id = auth.uid() OR (workspace_id IS NOT NULL AND public.is_workspace_member(workspace_id, ARRAY['owner','admin','editor'])))
  );

DROP POLICY IF EXISTS "Users manage own fonts" ON public.user_fonts;
DROP POLICY IF EXISTS "Users view own fonts" ON public.user_fonts;
CREATE POLICY "Users view own fonts" ON public.user_fonts FOR SELECT
  TO authenticated USING (owner_id = auth.uid() OR (workspace_id IS NOT NULL AND public.is_workspace_member(workspace_id)));
CREATE POLICY "Active users write own fonts" ON public.user_fonts FOR ALL
  TO authenticated
  USING (NOT public.is_user_suspended(auth.uid()) AND owner_id = auth.uid())
  WITH CHECK (NOT public.is_user_suspended(auth.uid()) AND owner_id = auth.uid());

-- 4. PRESENTATIONS, SLIDES, ELEMENTS, COLLECTIONS, SHARING, COLLABORATION
DROP POLICY IF EXISTS "Authenticated users create presentations" ON public.presentations;
CREATE POLICY "Authenticated users create presentations" ON public.presentations FOR INSERT
  TO authenticated
  WITH CHECK (
    created_by = auth.uid()
    AND NOT public.is_user_suspended(auth.uid())
    AND (workspace_id IS NULL OR public.is_workspace_member(workspace_id, ARRAY['owner','admin','editor']))
  );

DROP POLICY IF EXISTS "Editors update presentations" ON public.presentations;
CREATE POLICY "Editors update presentations" ON public.presentations FOR UPDATE
  TO authenticated
  USING (NOT public.is_user_suspended(auth.uid()) AND public.can_access_presentation(id, TRUE))
  WITH CHECK (NOT public.is_user_suspended(auth.uid()) AND public.can_access_presentation(id, TRUE));

DROP POLICY IF EXISTS "Owners delete presentations" ON public.presentations;
CREATE POLICY "Owners delete presentations" ON public.presentations FOR DELETE
  TO authenticated
  USING (
    NOT public.is_user_suspended(auth.uid())
    AND (created_by = auth.uid() OR (workspace_id IS NOT NULL AND public.is_workspace_member(workspace_id, ARRAY['owner','admin'])))
  );

DROP POLICY IF EXISTS "Edit slides of editable presentations" ON public.presentation_slides;
CREATE POLICY "Edit slides of editable presentations" ON public.presentation_slides FOR ALL
  TO authenticated
  USING (NOT public.is_user_suspended(auth.uid()) AND public.can_access_presentation(presentation_id, TRUE))
  WITH CHECK (NOT public.is_user_suspended(auth.uid()) AND public.can_access_presentation(presentation_id, TRUE));

DROP POLICY IF EXISTS "Edit elements of editable slides" ON public.slide_elements;
CREATE POLICY "Edit elements of editable slides" ON public.slide_elements FOR ALL
  TO authenticated
  USING (
    NOT public.is_user_suspended(auth.uid())
    AND EXISTS (SELECT 1 FROM public.presentation_slides s WHERE s.id = slide_elements.slide_id AND public.can_access_presentation(s.presentation_id, TRUE))
  )
  WITH CHECK (
    NOT public.is_user_suspended(auth.uid())
    AND EXISTS (SELECT 1 FROM public.presentation_slides s WHERE s.id = slide_elements.slide_id AND public.can_access_presentation(s.presentation_id, TRUE))
  );

DROP POLICY IF EXISTS "View presentation assets" ON public.presentation_assets;
CREATE POLICY "View presentation assets" ON public.presentation_assets FOR SELECT
  TO authenticated
  USING (public.can_access_presentation(presentation_id, FALSE));

DROP POLICY IF EXISTS "Manage presentation assets" ON public.presentation_assets;
CREATE POLICY "Manage presentation assets" ON public.presentation_assets FOR ALL
  TO authenticated
  USING (NOT public.is_user_suspended(auth.uid()) AND public.can_access_presentation(presentation_id, TRUE))
  WITH CHECK (NOT public.is_user_suspended(auth.uid()) AND public.can_access_presentation(presentation_id, TRUE));

DROP POLICY IF EXISTS "Create presentation versions" ON public.presentation_versions;
CREATE POLICY "Create presentation versions" ON public.presentation_versions FOR INSERT
  TO authenticated
  WITH CHECK (NOT public.is_user_suspended(auth.uid()) AND public.can_access_presentation(presentation_id, TRUE));

DROP POLICY IF EXISTS "Users manage own template favourites" ON public.template_favourites;
CREATE POLICY "Users manage own template favourites" ON public.template_favourites FOR ALL
  TO authenticated
  USING (user_id = auth.uid() AND NOT public.is_user_suspended(auth.uid()))
  WITH CHECK (user_id = auth.uid() AND NOT public.is_user_suspended(auth.uid()));

DROP POLICY IF EXISTS "Users track own template copies" ON public.template_copies;
DROP POLICY IF EXISTS "Users view own template copies" ON public.template_copies;
CREATE POLICY "Users view own template copies" ON public.template_copies FOR SELECT
  TO authenticated USING (copied_by = auth.uid());
CREATE POLICY "Active users write template copies" ON public.template_copies FOR ALL
  TO authenticated
  USING (copied_by = auth.uid() AND NOT public.is_user_suspended(auth.uid()))
  WITH CHECK (copied_by = auth.uid() AND NOT public.is_user_suspended(auth.uid()));

DROP POLICY IF EXISTS "Authenticated users manage own or workspace collections" ON public.collections;
CREATE POLICY "Authenticated users manage own or workspace collections" ON public.collections FOR ALL
  TO authenticated
  USING (
    NOT public.is_user_suspended(auth.uid())
    AND (created_by = auth.uid() OR (workspace_id IS NOT NULL AND public.is_workspace_member(workspace_id, ARRAY['owner','admin','editor'])))
  )
  WITH CHECK (
    NOT public.is_user_suspended(auth.uid())
    AND created_by = auth.uid()
    AND (workspace_id IS NULL OR public.is_workspace_member(workspace_id, ARRAY['owner','admin','editor']))
  );

DROP POLICY IF EXISTS "Manage collection songs if collection editable" ON public.collection_songs;
CREATE POLICY "Manage collection songs if collection editable" ON public.collection_songs FOR ALL
  TO authenticated
  USING (
    NOT public.is_user_suspended(auth.uid())
    AND EXISTS (SELECT 1 FROM public.collections c WHERE c.id = collection_songs.collection_id AND (c.created_by = auth.uid() OR (c.workspace_id IS NOT NULL AND public.is_workspace_member(c.workspace_id, ARRAY['owner','admin','editor']))))
  )
  WITH CHECK (
    NOT public.is_user_suspended(auth.uid())
    AND EXISTS (SELECT 1 FROM public.collections c WHERE c.id = collection_songs.collection_id AND (c.created_by = auth.uid() OR (c.workspace_id IS NOT NULL AND public.is_workspace_member(c.workspace_id, ARRAY['owner','admin','editor']))))
  );

DROP POLICY IF EXISTS "Creators manage shared links" ON public.shared_links;
DROP POLICY IF EXISTS "Creators view shared links" ON public.shared_links;
CREATE POLICY "Creators view shared links" ON public.shared_links FOR SELECT
  TO authenticated USING (created_by = auth.uid() OR public.is_platform_admin(auth.uid()));
CREATE POLICY "Active creators write shared links" ON public.shared_links FOR ALL
  TO authenticated
  USING (created_by = auth.uid() AND NOT public.is_user_suspended(auth.uid()))
  WITH CHECK (created_by = auth.uid() AND NOT public.is_user_suspended(auth.uid()));

DROP POLICY IF EXISTS "Workspace admins or presentation owners create invitations" ON public.invitations;
CREATE POLICY "Workspace admins or presentation owners create invitations" ON public.invitations FOR INSERT
  TO authenticated
  WITH CHECK (
    invited_by = auth.uid()
    AND NOT public.is_user_suspended(auth.uid())
    AND ((workspace_id IS NOT NULL AND public.is_workspace_member(workspace_id, ARRAY['owner','admin'])) OR (presentation_id IS NOT NULL AND public.can_access_presentation(presentation_id, TRUE)))
  );

DROP POLICY IF EXISTS "Inviters or invitees update invitations" ON public.invitations;
CREATE POLICY "Inviters or invitees update invitations" ON public.invitations FOR UPDATE
  TO authenticated
  USING (
    NOT public.is_user_suspended(auth.uid())
    AND (
      invited_by = auth.uid()
      OR LOWER(invited_email) = LOWER(COALESCE((SELECT email FROM public.profiles WHERE id = auth.uid()), ''))
      OR (workspace_id IS NOT NULL AND public.is_workspace_member(workspace_id, ARRAY['owner','admin']))
    )
  )
  WITH CHECK (
    NOT public.is_user_suspended(auth.uid())
    AND (
      invited_by = auth.uid()
      OR (workspace_id IS NOT NULL AND public.is_workspace_member(workspace_id, ARRAY['owner','admin']))
      OR (
        accepted_by = auth.uid()
        AND status IN ('accepted', 'declined')
        AND LOWER(invited_email) = LOWER(COALESCE((SELECT email FROM public.profiles WHERE id = auth.uid()), ''))
      )
    )
  );

DROP POLICY IF EXISTS "Authenticated users insert activity logs" ON public.activity_logs;
CREATE POLICY "Active users insert activity logs" ON public.activity_logs FOR INSERT
  TO authenticated
  WITH CHECK (actor_id = auth.uid() AND NOT public.is_user_suspended(auth.uid()));

DROP POLICY IF EXISTS "Authenticated users manage collaboration sessions on accessible resources" ON public.collaboration_sessions;
DROP POLICY IF EXISTS "View collaboration sessions" ON public.collaboration_sessions;
CREATE POLICY "View collaboration sessions" ON public.collaboration_sessions FOR SELECT
  TO authenticated
  USING (user_id = auth.uid() OR (resource_type = 'presentation' AND public.can_access_presentation(resource_id, FALSE)) OR (resource_type = 'workspace' AND public.is_workspace_member(resource_id)));
CREATE POLICY "Active users write collaboration sessions" ON public.collaboration_sessions FOR ALL
  TO authenticated
  USING (user_id = auth.uid() AND NOT public.is_user_suspended(auth.uid()))
  WITH CHECK (user_id = auth.uid() AND NOT public.is_user_suspended(auth.uid()));

-- 5. V2 TABLES (QUOTES, SERVICE PLANS, LIVE SESSIONS, BIBLE USER WRITES) SUSPENSION ENFORCEMENT
DROP POLICY IF EXISTS "Authenticated users manage own christian quotes" ON public.christian_quotes;
CREATE POLICY "Authenticated users manage own christian quotes" ON public.christian_quotes FOR ALL
  TO authenticated
  USING (public.is_platform_admin(auth.uid()) OR (created_by = auth.uid() AND NOT public.is_user_suspended(auth.uid())))
  WITH CHECK (public.is_platform_admin(auth.uid()) OR (created_by = auth.uid() AND NOT public.is_user_suspended(auth.uid())));

DROP POLICY IF EXISTS "Manage own or workspace service plans" ON public.service_plans;
CREATE POLICY "Manage own or workspace service plans" ON public.service_plans FOR ALL
  TO authenticated
  USING (NOT public.is_user_suspended(auth.uid()) AND (created_by = auth.uid() OR (workspace_id IS NOT NULL AND public.is_workspace_member(workspace_id, ARRAY['owner','admin','editor']))))
  WITH CHECK (NOT public.is_user_suspended(auth.uid()) AND created_by = auth.uid() AND (workspace_id IS NULL OR public.is_workspace_member(workspace_id, ARRAY['owner','admin','editor'])));

DROP POLICY IF EXISTS "Manage service plan items" ON public.service_plan_items;
CREATE POLICY "Manage service plan items" ON public.service_plan_items FOR ALL
  TO authenticated
  USING (NOT public.is_user_suspended(auth.uid()) AND EXISTS (SELECT 1 FROM public.service_plans sp WHERE sp.id = service_plan_items.service_plan_id AND (sp.created_by = auth.uid() OR (sp.workspace_id IS NOT NULL AND public.is_workspace_member(sp.workspace_id, ARRAY['owner','admin','editor'])))))
  WITH CHECK (NOT public.is_user_suspended(auth.uid()) AND EXISTS (SELECT 1 FROM public.service_plans sp WHERE sp.id = service_plan_items.service_plan_id AND (sp.created_by = auth.uid() OR (sp.workspace_id IS NOT NULL AND public.is_workspace_member(sp.workspace_id, ARRAY['owner','admin','editor'])))));

DROP POLICY IF EXISTS "Host manages live presentation sessions" ON public.live_presentation_sessions;
CREATE POLICY "Host manages live presentation sessions" ON public.live_presentation_sessions FOR ALL
  TO authenticated
  USING (NOT public.is_user_suspended(auth.uid()) AND (host_user_id = auth.uid() OR public.can_access_presentation(presentation_id, TRUE)))
  WITH CHECK (NOT public.is_user_suspended(auth.uid()) AND host_user_id = auth.uid() AND public.can_access_presentation(presentation_id, TRUE));

DROP POLICY IF EXISTS "Users manage own bookmarks" ON public.bible_bookmarks;
DROP POLICY IF EXISTS "Users view own bookmarks" ON public.bible_bookmarks;
CREATE POLICY "Users view own bookmarks" ON public.bible_bookmarks FOR SELECT TO authenticated USING (user_id = auth.uid());
CREATE POLICY "Active users write own bookmarks" ON public.bible_bookmarks FOR ALL TO authenticated
  USING (user_id = auth.uid() AND NOT public.is_user_suspended(auth.uid()))
  WITH CHECK (user_id = auth.uid() AND NOT public.is_user_suspended(auth.uid()));

DROP POLICY IF EXISTS "Users manage own highlights" ON public.bible_highlights;
DROP POLICY IF EXISTS "Users view own highlights" ON public.bible_highlights;
CREATE POLICY "Users view own highlights" ON public.bible_highlights FOR SELECT TO authenticated USING (user_id = auth.uid());
CREATE POLICY "Active users write own highlights" ON public.bible_highlights FOR ALL TO authenticated
  USING (user_id = auth.uid() AND NOT public.is_user_suspended(auth.uid()))
  WITH CHECK (user_id = auth.uid() AND NOT public.is_user_suspended(auth.uid()));

DROP POLICY IF EXISTS "Users manage own journal entries" ON public.bible_journal_entries;
CREATE POLICY "Users manage own journal entries" ON public.bible_journal_entries FOR INSERT TO authenticated
  WITH CHECK (user_id = auth.uid() AND NOT public.is_user_suspended(auth.uid()));

DROP POLICY IF EXISTS "Users update own journal entries" ON public.bible_journal_entries;
CREATE POLICY "Users update own journal entries" ON public.bible_journal_entries FOR UPDATE TO authenticated
  USING (user_id = auth.uid() AND NOT public.is_user_suspended(auth.uid()))
  WITH CHECK (user_id = auth.uid() AND NOT public.is_user_suspended(auth.uid()));

DROP POLICY IF EXISTS "Users delete own journal entries" ON public.bible_journal_entries;
CREATE POLICY "Users delete own journal entries" ON public.bible_journal_entries FOR DELETE TO authenticated
  USING (user_id = auth.uid() AND NOT public.is_user_suspended(auth.uid()));

DROP POLICY IF EXISTS "Users manage own bible notes" ON public.bible_notes;
DROP POLICY IF EXISTS "Users view bible notes" ON public.bible_notes;
CREATE POLICY "Users view bible notes" ON public.bible_notes FOR SELECT TO authenticated
  USING (user_id = auth.uid() OR is_private = FALSE);
CREATE POLICY "Active users write own bible notes" ON public.bible_notes FOR ALL TO authenticated
  USING (user_id = auth.uid() AND NOT public.is_user_suspended(auth.uid()))
  WITH CHECK (user_id = auth.uid() AND NOT public.is_user_suspended(auth.uid()));

DROP POLICY IF EXISTS "Users manage own reading progress" ON public.bible_reading_progress;
DROP POLICY IF EXISTS "Users view own reading progress" ON public.bible_reading_progress;
CREATE POLICY "Users view own reading progress" ON public.bible_reading_progress FOR SELECT TO authenticated
  USING (user_id = auth.uid());
CREATE POLICY "Active users write own reading progress" ON public.bible_reading_progress FOR ALL TO authenticated
  USING (user_id = auth.uid() AND NOT public.is_user_suspended(auth.uid()))
  WITH CHECK (user_id = auth.uid() AND NOT public.is_user_suspended(auth.uid()));

DROP POLICY IF EXISTS "Users manage own reading history" ON public.bible_reading_history;
DROP POLICY IF EXISTS "Users view own reading history" ON public.bible_reading_history;
CREATE POLICY "Users view own reading history" ON public.bible_reading_history FOR SELECT TO authenticated
  USING (user_id = auth.uid());
CREATE POLICY "Active users write own reading history" ON public.bible_reading_history FOR ALL TO authenticated
  USING (user_id = auth.uid() AND NOT public.is_user_suspended(auth.uid()))
  WITH CHECK (user_id = auth.uid() AND NOT public.is_user_suspended(auth.uid()));

DROP POLICY IF EXISTS "Users manage own verse collections" ON public.bible_verse_collections;
DROP POLICY IF EXISTS "Users view own verse collections" ON public.bible_verse_collections;
CREATE POLICY "Users view own verse collections" ON public.bible_verse_collections FOR SELECT TO authenticated
  USING (user_id = auth.uid());
CREATE POLICY "Active users write own verse collections" ON public.bible_verse_collections FOR ALL TO authenticated
  USING (user_id = auth.uid() AND NOT public.is_user_suspended(auth.uid()))
  WITH CHECK (user_id = auth.uid() AND NOT public.is_user_suspended(auth.uid()));

DROP POLICY IF EXISTS "Users manage own verse collection items" ON public.bible_verse_collection_items;
DROP POLICY IF EXISTS "Users view own verse collection items" ON public.bible_verse_collection_items;
CREATE POLICY "Users view own verse collection items" ON public.bible_verse_collection_items FOR SELECT TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.bible_verse_collections c
    WHERE c.id = bible_verse_collection_items.collection_id AND c.user_id = auth.uid()
  ));
CREATE POLICY "Active users write own verse collection items" ON public.bible_verse_collection_items FOR ALL TO authenticated
  USING (
    NOT public.is_user_suspended(auth.uid())
    AND EXISTS (
      SELECT 1 FROM public.bible_verse_collections c
      WHERE c.id = bible_verse_collection_items.collection_id AND c.user_id = auth.uid()
    )
  )
  WITH CHECK (
    NOT public.is_user_suspended(auth.uid())
    AND EXISTS (
      SELECT 1 FROM public.bible_verse_collections c
      WHERE c.id = bible_verse_collection_items.collection_id AND c.user_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS "Users manage own journal categories" ON public.journal_categories;
DROP POLICY IF EXISTS "Users view own journal categories" ON public.journal_categories;
CREATE POLICY "Users view own journal categories" ON public.journal_categories FOR SELECT TO authenticated
  USING (user_id = auth.uid());
CREATE POLICY "Active users write own journal categories" ON public.journal_categories FOR ALL TO authenticated
  USING (user_id = auth.uid() AND NOT public.is_user_suspended(auth.uid()))
  WITH CHECK (user_id = auth.uid() AND NOT public.is_user_suspended(auth.uid()));

DROP POLICY IF EXISTS "Manage own or workspace master slide templates" ON public.master_slide_templates;
CREATE POLICY "Manage own or workspace master slide templates" ON public.master_slide_templates FOR ALL TO authenticated
  USING (
    NOT public.is_user_suspended(auth.uid())
    AND (owner_id = auth.uid() OR (workspace_id IS NOT NULL AND public.is_workspace_member(workspace_id, ARRAY['owner','admin','editor'])))
  )
  WITH CHECK (
    NOT public.is_user_suspended(auth.uid())
    AND (owner_id = auth.uid() OR (workspace_id IS NOT NULL AND public.is_workspace_member(workspace_id, ARRAY['owner','admin','editor'])))
  );

DROP POLICY IF EXISTS "Edit presentation animations" ON public.presentation_animations;
CREATE POLICY "Edit presentation animations" ON public.presentation_animations FOR ALL TO authenticated
  USING (
    NOT public.is_user_suspended(auth.uid())
    AND EXISTS (
      SELECT 1 FROM public.presentation_slides s
      WHERE s.id = presentation_animations.slide_id AND public.can_access_presentation(s.presentation_id, TRUE)
    )
  )
  WITH CHECK (
    NOT public.is_user_suspended(auth.uid())
    AND EXISTS (
      SELECT 1 FROM public.presentation_slides s
      WHERE s.id = presentation_animations.slide_id AND public.can_access_presentation(s.presentation_id, TRUE)
    )
  );

DROP POLICY IF EXISTS "Manage own or workspace background assets" ON public.background_assets;
CREATE POLICY "Manage own or workspace background assets" ON public.background_assets FOR ALL TO authenticated
  USING (
    NOT public.is_user_suspended(auth.uid())
    AND (owner_id = auth.uid() OR (workspace_id IS NOT NULL AND public.is_workspace_member(workspace_id, ARRAY['owner','admin','editor'])))
  )
  WITH CHECK (
    NOT public.is_user_suspended(auth.uid())
    AND (owner_id = auth.uid() OR (workspace_id IS NOT NULL AND public.is_workspace_member(workspace_id, ARRAY['owner','admin','editor'])))
  );

-- 6. RPC FOR PLATFORM ADMINS TO VIEW RECENT CONTENT & LISTINGS CLEANLY
CREATE OR REPLACE FUNCTION public.admin_moderate_content(
  p_content_type TEXT, -- 'song' | 'template'
  p_content_id UUID,
  p_moderation_status TEXT, -- 'published' | 'unpublished' | 'hidden' | 'removed'
  p_is_featured BOOLEAN DEFAULT NULL,
  p_moderation_note TEXT DEFAULT ''
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_owner UUID;
  v_title TEXT;
BEGIN
  IF NOT public.is_platform_admin(auth.uid()) THEN
    RAISE EXCEPTION 'Administrator privileges required.';
  END IF;

  IF p_moderation_status NOT IN ('published', 'unpublished', 'hidden', 'removed') THEN
    RAISE EXCEPTION 'Invalid moderation status.';
  END IF;

  IF p_content_type = 'song' THEN
    UPDATE public.songs
    SET
      moderation_status = p_moderation_status,
      moderation_note = COALESCE(p_moderation_note, ''),
      moderated_by = auth.uid(),
      moderated_at = NOW(),
      is_featured = COALESCE(p_is_featured, is_featured)
    WHERE id = p_content_id
    RETURNING created_by, title INTO v_owner, v_title;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Target song not found.';
    END IF;
  ELSIF p_content_type = 'template' THEN
    UPDATE public.templates
    SET
      moderation_status = p_moderation_status,
      moderation_note = COALESCE(p_moderation_note, ''),
      moderated_by = auth.uid(),
      moderated_at = NOW(),
      is_featured = COALESCE(p_is_featured, is_featured)
    WHERE id = p_content_id
    RETURNING creator_id, title INTO v_owner, v_title;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Target template not found.';
    END IF;
  ELSE
    RAISE EXCEPTION 'Unsupported content_type: %', p_content_type;
  END IF;

  INSERT INTO public.activity_logs (actor_id, action, resource_type, resource_id, summary, metadata)
  VALUES (
    auth.uid(),
    'admin_moderate_' || p_content_type,
    p_content_type,
    p_content_id,
    'Set ' || p_content_type || ' "' || COALESCE(v_title, p_content_id::text) || '" status=' || p_moderation_status,
    jsonb_build_object('moderation_status', p_moderation_status, 'is_featured', p_is_featured, 'note', COALESCE(p_moderation_note, ''))
  );

  IF v_owner IS NOT NULL AND p_moderation_status IN ('hidden', 'removed') THEN
    PERFORM public.send_user_notification(
      v_owner,
      'moderation_alerts',
      'content_moderated',
      'Moderation Notice: "' || COALESCE(v_title, p_content_type) || '"',
      COALESCE(NULLIF(p_moderation_note, ''), 'Status changed to ' || p_moderation_status || ' by an administrator.'),
      '/account',
      jsonb_build_object('content_type', p_content_type, 'content_id', p_content_id, 'moderation_status', p_moderation_status)
    );
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_moderate_content(TEXT, UUID, TEXT, BOOLEAN, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_moderate_content(TEXT, UUID, TEXT, BOOLEAN, TEXT) TO authenticated;

-- 7. SUPABASE STORAGE (storage.objects) SUSPENSION ENFORCEMENT & ADMIN MODERATION
-- Buckets covered: avatars (public read, user-folder write), media-assets (private RLS), user-fonts (public read, user-folder write)
-- Fixes:
--   1. Prevents suspended accounts from uploading (INSERT), overwriting (UPDATE), or deleting (DELETE) files.
--   2. Adds explicit WITH CHECK on UPDATE policies to prevent cross-folder path hijacking.
--   3. Grants active platform admins SELECT (on media-assets) and DELETE moderation permissions across all 3 buckets.

-- 7A. avatars bucket
DROP POLICY IF EXISTS "Avatar images are publicly accessible" ON storage.objects;
CREATE POLICY "Avatar images are publicly accessible"
  ON storage.objects FOR SELECT
  USING (bucket_id = 'avatars');

DROP POLICY IF EXISTS "Users upload own avatar" ON storage.objects;
CREATE POLICY "Users upload own avatar"
  ON storage.objects FOR INSERT
  TO authenticated
  WITH CHECK (
    bucket_id = 'avatars'
    AND NOT public.is_user_suspended(auth.uid())
    AND (storage.foldername(name))[1] = auth.uid()::text
  );

DROP POLICY IF EXISTS "Users update own avatar" ON storage.objects;
CREATE POLICY "Users update own avatar"
  ON storage.objects FOR UPDATE
  TO authenticated
  USING (
    bucket_id = 'avatars'
    AND (
      public.is_platform_admin(auth.uid())
      OR ((storage.foldername(name))[1] = auth.uid()::text AND NOT public.is_user_suspended(auth.uid()))
    )
  )
  WITH CHECK (
    bucket_id = 'avatars'
    AND (
      public.is_platform_admin(auth.uid())
      OR ((storage.foldername(name))[1] = auth.uid()::text AND NOT public.is_user_suspended(auth.uid()))
    )
  );

DROP POLICY IF EXISTS "Users delete own avatar" ON storage.objects;
CREATE POLICY "Users delete own avatar"
  ON storage.objects FOR DELETE
  TO authenticated
  USING (
    bucket_id = 'avatars'
    AND (
      public.is_platform_admin(auth.uid())
      OR ((storage.foldername(name))[1] = auth.uid()::text AND NOT public.is_user_suspended(auth.uid()))
    )
  );

-- 7B. media-assets bucket (private, folder structure: <user_id>/... or workspace/<workspace_uuid>/...)
DROP POLICY IF EXISTS "Authenticated users read own or workspace media files" ON storage.objects;
CREATE POLICY "Authenticated users read own or workspace media files"
  ON storage.objects FOR SELECT
  TO authenticated
  USING (
    bucket_id = 'media-assets'
    AND (
      public.is_platform_admin(auth.uid())
      OR (storage.foldername(name))[1] = auth.uid()::text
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
    AND NOT public.is_user_suspended(auth.uid())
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

DROP POLICY IF EXISTS "Authenticated users update own or workspace media files" ON storage.objects;
CREATE POLICY "Authenticated users update own or workspace media files"
  ON storage.objects FOR UPDATE
  TO authenticated
  USING (
    bucket_id = 'media-assets'
    AND (
      public.is_platform_admin(auth.uid())
      OR (
        NOT public.is_user_suspended(auth.uid())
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
      )
    )
  )
  WITH CHECK (
    bucket_id = 'media-assets'
    AND (
      public.is_platform_admin(auth.uid())
      OR (
        NOT public.is_user_suspended(auth.uid())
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
      )
    )
  );

DROP POLICY IF EXISTS "Authenticated users delete own media files" ON storage.objects;
CREATE POLICY "Authenticated users delete own media files"
  ON storage.objects FOR DELETE
  TO authenticated
  USING (
    bucket_id = 'media-assets'
    AND (
      public.is_platform_admin(auth.uid())
      OR (
        NOT public.is_user_suspended(auth.uid())
        AND (
          (storage.foldername(name))[1] = auth.uid()::text
          OR (
            CASE
              WHEN (storage.foldername(name))[1] = 'workspace'
                AND (storage.foldername(name))[2] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
              THEN public.is_workspace_member(((storage.foldername(name))[2])::uuid, ARRAY['owner','admin'])
              ELSE FALSE
            END
          )
        )
      )
    )
  );

-- 7C. user-fonts bucket (public URL reads for presentation rendering, user-scoped writes)
DROP POLICY IF EXISTS "User fonts are readable" ON storage.objects;
CREATE POLICY "User fonts are readable"
  ON storage.objects FOR SELECT
  USING (bucket_id = 'user-fonts');

DROP POLICY IF EXISTS "Users upload own fonts" ON storage.objects;
CREATE POLICY "Users upload own fonts"
  ON storage.objects FOR INSERT
  TO authenticated
  WITH CHECK (
    bucket_id = 'user-fonts'
    AND NOT public.is_user_suspended(auth.uid())
    AND (storage.foldername(name))[1] = auth.uid()::text
  );

DROP POLICY IF EXISTS "Users update own fonts" ON storage.objects;
CREATE POLICY "Users update own fonts"
  ON storage.objects FOR UPDATE
  TO authenticated
  USING (
    bucket_id = 'user-fonts'
    AND (
      public.is_platform_admin(auth.uid())
      OR ((storage.foldername(name))[1] = auth.uid()::text AND NOT public.is_user_suspended(auth.uid()))
    )
  )
  WITH CHECK (
    bucket_id = 'user-fonts'
    AND (
      public.is_platform_admin(auth.uid())
      OR ((storage.foldername(name))[1] = auth.uid()::text AND NOT public.is_user_suspended(auth.uid()))
    )
  );

DROP POLICY IF EXISTS "Users delete own fonts" ON storage.objects;
CREATE POLICY "Users delete own fonts"
  ON storage.objects FOR DELETE
  TO authenticated
  USING (
    bucket_id = 'user-fonts'
    AND (
      public.is_platform_admin(auth.uid())
      OR ((storage.foldername(name))[1] = auth.uid()::text AND NOT public.is_user_suspended(auth.uid()))
    )
  );
