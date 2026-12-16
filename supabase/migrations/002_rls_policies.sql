-- LyricalChurch Row Level Security (RLS) Policies & Helper Functions
-- Uses SECURITY DEFINER helpers to prevent recursive RLS checks on workspace_members.

CREATE OR REPLACE FUNCTION public.is_workspace_member(ws_id UUID, allowed_roles TEXT[] DEFAULT ARRAY['owner','admin','editor','viewer'])
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.workspace_members wm
    WHERE wm.workspace_id = ws_id
      AND wm.user_id = auth.uid()
      AND wm.role = ANY(allowed_roles)
  );
$$;

CREATE OR REPLACE FUNCTION public.can_access_presentation(pres_id UUID, require_edit BOOLEAN DEFAULT FALSE)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.presentations p
    WHERE p.id = pres_id
      AND (
        p.created_by = auth.uid()
        OR (NOT require_edit AND p.is_public = TRUE)
        OR (
          p.workspace_id IS NOT NULL
          AND public.is_workspace_member(
            p.workspace_id,
            CASE WHEN require_edit THEN ARRAY['owner','admin','editor'] ELSE ARRAY['owner','admin','editor','viewer'] END
          )
        )
        OR EXISTS (
          SELECT 1 FROM public.invitations inv
          WHERE inv.presentation_id = p.id
            AND inv.accepted_by = auth.uid()
            AND inv.status = 'accepted'
            AND (NOT require_edit OR inv.role IN ('edit', 'manage'))
        )
      )
  );
$$;

-- Enable RLS on all tables
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.song_categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.song_artists ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.songs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lyrics ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lyric_sections ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.chords ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.song_favourites ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.song_edit_suggestions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.workspaces ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.workspace_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ministries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ministry_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.workspace_folders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.media_assets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_fonts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.presentations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.presentation_slides ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.slide_elements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.presentation_assets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.presentation_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.templates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.template_favourites ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.template_copies ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.collections ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.collection_songs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shared_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.invitations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.collaboration_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.comments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.activity_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;

-- PROFILES
DROP POLICY IF EXISTS "Public profiles are viewable or own profile" ON public.profiles;
CREATE POLICY "Public profiles are viewable or own profile" ON public.profiles FOR SELECT
  USING (is_public = TRUE OR auth.uid() = id);

DROP POLICY IF EXISTS "Users can update own profile" ON public.profiles;
CREATE POLICY "Users can update own profile" ON public.profiles FOR UPDATE
  USING (auth.uid() = id)
  WITH CHECK (auth.uid() = id);

DROP POLICY IF EXISTS "Users can insert own profile" ON public.profiles;
CREATE POLICY "Users can insert own profile" ON public.profiles FOR INSERT
  WITH CHECK (auth.uid() = id);

-- SONG CATEGORIES & ARTISTS (Public read, authenticated create)
DROP POLICY IF EXISTS "Anyone can view song categories" ON public.song_categories;
CREATE POLICY "Anyone can view song categories" ON public.song_categories FOR SELECT USING (TRUE);

DROP POLICY IF EXISTS "Anyone can view song artists" ON public.song_artists;
CREATE POLICY "Anyone can view song artists" ON public.song_artists FOR SELECT USING (TRUE);

DROP POLICY IF EXISTS "Authenticated users can add song artists" ON public.song_artists;
CREATE POLICY "Authenticated users can add song artists" ON public.song_artists FOR INSERT
  TO authenticated WITH CHECK (TRUE);

-- SONGS
DROP POLICY IF EXISTS "Public or workspace songs are viewable" ON public.songs;
CREATE POLICY "Public or workspace songs are viewable" ON public.songs FOR SELECT
  USING (
    is_public = TRUE
    OR created_by = auth.uid()
    OR (workspace_id IS NOT NULL AND public.is_workspace_member(workspace_id))
  );

DROP POLICY IF EXISTS "Authenticated users can create songs" ON public.songs;
CREATE POLICY "Authenticated users can create songs" ON public.songs FOR INSERT
  TO authenticated
  WITH CHECK (
    created_by = auth.uid()
    AND (workspace_id IS NULL OR public.is_workspace_member(workspace_id, ARRAY['owner','admin','editor']))
  );

DROP POLICY IF EXISTS "Owners or workspace editors can update songs" ON public.songs;
CREATE POLICY "Owners or workspace editors can update songs" ON public.songs FOR UPDATE
  TO authenticated
  USING (
    created_by = auth.uid()
    OR (workspace_id IS NOT NULL AND public.is_workspace_member(workspace_id, ARRAY['owner','admin','editor']))
  );

DROP POLICY IF EXISTS "Owners or workspace admins can delete songs" ON public.songs;
CREATE POLICY "Owners or workspace admins can delete songs" ON public.songs FOR DELETE
  TO authenticated
  USING (
    created_by = auth.uid()
    OR (workspace_id IS NOT NULL AND public.is_workspace_member(workspace_id, ARRAY['owner','admin']))
  );

-- LYRICS, LYRIC SECTIONS, CHORDS (follow song access)
DROP POLICY IF EXISTS "View lyrics if song is accessible" ON public.lyrics;
CREATE POLICY "View lyrics if song is accessible" ON public.lyrics FOR SELECT
  USING (EXISTS (
    SELECT 1 FROM public.songs s WHERE s.id = lyrics.song_id
      AND (s.is_public = TRUE OR s.created_by = auth.uid() OR (s.workspace_id IS NOT NULL AND public.is_workspace_member(s.workspace_id)))
  ));

DROP POLICY IF EXISTS "Authenticated users manage lyrics on editable songs" ON public.lyrics;
CREATE POLICY "Authenticated users manage lyrics on editable songs" ON public.lyrics FOR ALL
  TO authenticated
  USING (
    created_by = auth.uid()
    OR EXISTS (
      SELECT 1 FROM public.songs s WHERE s.id = lyrics.song_id
        AND (s.created_by = auth.uid() OR (s.workspace_id IS NOT NULL AND public.is_workspace_member(s.workspace_id, ARRAY['owner','admin','editor'])))
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.songs s WHERE s.id = lyrics.song_id
        AND (s.created_by = auth.uid() OR s.is_public = TRUE OR (s.workspace_id IS NOT NULL AND public.is_workspace_member(s.workspace_id, ARRAY['owner','admin','editor'])))
    )
  );

DROP POLICY IF EXISTS "View lyric sections if song is accessible" ON public.lyric_sections;
CREATE POLICY "View lyric sections if song is accessible" ON public.lyric_sections FOR SELECT
  USING (EXISTS (
    SELECT 1 FROM public.songs s WHERE s.id = lyric_sections.song_id
      AND (s.is_public = TRUE OR s.created_by = auth.uid() OR (s.workspace_id IS NOT NULL AND public.is_workspace_member(s.workspace_id)))
  ));

DROP POLICY IF EXISTS "Manage lyric sections on editable songs" ON public.lyric_sections;
CREATE POLICY "Manage lyric sections on editable songs" ON public.lyric_sections FOR ALL
  TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.songs s WHERE s.id = lyric_sections.song_id
      AND (s.created_by = auth.uid() OR (s.workspace_id IS NOT NULL AND public.is_workspace_member(s.workspace_id, ARRAY['owner','admin','editor'])))
  ))
  WITH CHECK (EXISTS (
    SELECT 1 FROM public.songs s WHERE s.id = lyric_sections.song_id
      AND (s.created_by = auth.uid() OR (s.workspace_id IS NOT NULL AND public.is_workspace_member(s.workspace_id, ARRAY['owner','admin','editor'])))
  ));

DROP POLICY IF EXISTS "View chords if song is accessible" ON public.chords;
CREATE POLICY "View chords if song is accessible" ON public.chords FOR SELECT
  USING (EXISTS (
    SELECT 1 FROM public.songs s WHERE s.id = chords.song_id
      AND (s.is_public = TRUE OR s.created_by = auth.uid() OR (s.workspace_id IS NOT NULL AND public.is_workspace_member(s.workspace_id)))
  ));

DROP POLICY IF EXISTS "Manage chords on editable songs" ON public.chords;
CREATE POLICY "Manage chords on editable songs" ON public.chords FOR ALL
  TO authenticated
  USING (
    created_by = auth.uid()
    OR EXISTS (
      SELECT 1 FROM public.songs s WHERE s.id = chords.song_id
        AND (s.created_by = auth.uid() OR (s.workspace_id IS NOT NULL AND public.is_workspace_member(s.workspace_id, ARRAY['owner','admin','editor'])))
    )
  )
  WITH CHECK (
    created_by = auth.uid()
    OR EXISTS (
      SELECT 1 FROM public.songs s WHERE s.id = chords.song_id
        AND (s.created_by = auth.uid() OR (s.workspace_id IS NOT NULL AND public.is_workspace_member(s.workspace_id, ARRAY['owner','admin','editor'])))
    )
  );

-- SONG FAVOURITES & SUGGESTIONS
DROP POLICY IF EXISTS "Users manage own song favourites" ON public.song_favourites;
CREATE POLICY "Users manage own song favourites" ON public.song_favourites FOR ALL
  TO authenticated
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());

DROP POLICY IF EXISTS "Users view own suggestions or submit suggestions" ON public.song_edit_suggestions;
CREATE POLICY "Users view own suggestions or submit suggestions" ON public.song_edit_suggestions FOR SELECT
  TO authenticated
  USING (suggested_by = auth.uid());

DROP POLICY IF EXISTS "Authenticated users submit edit suggestions" ON public.song_edit_suggestions;
CREATE POLICY "Authenticated users submit edit suggestions" ON public.song_edit_suggestions FOR INSERT
  TO authenticated
  WITH CHECK (suggested_by = auth.uid());

-- WORKSPACES & MEMBERS
DROP POLICY IF EXISTS "Members view their workspaces" ON public.workspaces;
CREATE POLICY "Members view their workspaces" ON public.workspaces FOR SELECT
  TO authenticated
  USING (owner_id = auth.uid() OR public.is_workspace_member(id));

DROP POLICY IF EXISTS "Users create workspaces" ON public.workspaces;
CREATE POLICY "Users create workspaces" ON public.workspaces FOR INSERT
  TO authenticated
  WITH CHECK (owner_id = auth.uid());

DROP POLICY IF EXISTS "Workspace owners and admins update workspace" ON public.workspaces;
CREATE POLICY "Workspace owners and admins update workspace" ON public.workspaces FOR UPDATE
  TO authenticated
  USING (owner_id = auth.uid() OR public.is_workspace_member(id, ARRAY['owner','admin']));

DROP POLICY IF EXISTS "Workspace owners delete workspace" ON public.workspaces;
CREATE POLICY "Workspace owners delete workspace" ON public.workspaces FOR DELETE
  TO authenticated
  USING (owner_id = auth.uid());

DROP POLICY IF EXISTS "Members view workspace membership" ON public.workspace_members;
CREATE POLICY "Members view workspace membership" ON public.workspace_members FOR SELECT
  TO authenticated
  USING (user_id = auth.uid() OR public.is_workspace_member(workspace_id));

DROP POLICY IF EXISTS "Workspace admins manage members" ON public.workspace_members;
CREATE POLICY "Workspace admins manage members" ON public.workspace_members FOR ALL
  TO authenticated
  USING (public.is_workspace_member(workspace_id, ARRAY['owner','admin']))
  WITH CHECK (public.is_workspace_member(workspace_id, ARRAY['owner','admin']));

-- MINISTRIES, MINISTRY MEMBERS, FOLDERS
DROP POLICY IF EXISTS "Workspace members view ministries" ON public.ministries;
CREATE POLICY "Workspace members view ministries" ON public.ministries FOR SELECT
  TO authenticated
  USING (public.is_workspace_member(workspace_id));

DROP POLICY IF EXISTS "Workspace editors manage ministries" ON public.ministries;
CREATE POLICY "Workspace editors manage ministries" ON public.ministries FOR ALL
  TO authenticated
  USING (public.is_workspace_member(workspace_id, ARRAY['owner','admin','editor']))
  WITH CHECK (public.is_workspace_member(workspace_id, ARRAY['owner','admin','editor']));

DROP POLICY IF EXISTS "View ministry members" ON public.ministry_members;
CREATE POLICY "View ministry members" ON public.ministry_members FOR SELECT
  TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.ministries m WHERE m.id = ministry_members.ministry_id AND public.is_workspace_member(m.workspace_id)
  ));

DROP POLICY IF EXISTS "Workspace admins manage ministry members" ON public.ministry_members;
CREATE POLICY "Workspace admins manage ministry members" ON public.ministry_members FOR ALL
  TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.ministries m WHERE m.id = ministry_members.ministry_id AND public.is_workspace_member(m.workspace_id, ARRAY['owner','admin','editor'])
  ))
  WITH CHECK (EXISTS (
    SELECT 1 FROM public.ministries m WHERE m.id = ministry_members.ministry_id AND public.is_workspace_member(m.workspace_id, ARRAY['owner','admin','editor'])
  ));

DROP POLICY IF EXISTS "Workspace members manage folders" ON public.workspace_folders;
CREATE POLICY "Workspace members manage folders" ON public.workspace_folders FOR ALL
  TO authenticated
  USING (public.is_workspace_member(workspace_id))
  WITH CHECK (public.is_workspace_member(workspace_id, ARRAY['owner','admin','editor']));

-- MEDIA ASSETS & USER FONTS
DROP POLICY IF EXISTS "View builtin, own, or workspace media" ON public.media_assets;
CREATE POLICY "View builtin, own, or workspace media" ON public.media_assets FOR SELECT
  USING (
    is_builtin = TRUE
    OR owner_id = auth.uid()
    OR (workspace_id IS NOT NULL AND public.is_workspace_member(workspace_id))
  );

DROP POLICY IF EXISTS "Authenticated users manage own or workspace media" ON public.media_assets;
CREATE POLICY "Authenticated users manage own or workspace media" ON public.media_assets FOR ALL
  TO authenticated
  USING (
    owner_id = auth.uid()
    OR (workspace_id IS NOT NULL AND public.is_workspace_member(workspace_id, ARRAY['owner','admin','editor']))
  )
  WITH CHECK (
    owner_id = auth.uid()
    OR (workspace_id IS NOT NULL AND public.is_workspace_member(workspace_id, ARRAY['owner','admin','editor']))
  );

DROP POLICY IF EXISTS "Users manage own fonts" ON public.user_fonts;
CREATE POLICY "Users manage own fonts" ON public.user_fonts FOR ALL
  TO authenticated
  USING (owner_id = auth.uid() OR (workspace_id IS NOT NULL AND public.is_workspace_member(workspace_id)))
  WITH CHECK (owner_id = auth.uid());

-- PRESENTATIONS, SLIDES, ELEMENTS, ASSETS, VERSIONS
DROP POLICY IF EXISTS "View accessible presentations" ON public.presentations;
CREATE POLICY "View accessible presentations" ON public.presentations FOR SELECT
  USING (public.can_access_presentation(id, FALSE));

DROP POLICY IF EXISTS "Authenticated users create presentations" ON public.presentations;
CREATE POLICY "Authenticated users create presentations" ON public.presentations FOR INSERT
  TO authenticated
  WITH CHECK (
    created_by = auth.uid()
    AND (workspace_id IS NULL OR public.is_workspace_member(workspace_id, ARRAY['owner','admin','editor']))
  );

DROP POLICY IF EXISTS "Editors update presentations" ON public.presentations;
CREATE POLICY "Editors update presentations" ON public.presentations FOR UPDATE
  TO authenticated
  USING (public.can_access_presentation(id, TRUE));

DROP POLICY IF EXISTS "Owners delete presentations" ON public.presentations;
CREATE POLICY "Owners delete presentations" ON public.presentations FOR DELETE
  TO authenticated
  USING (
    created_by = auth.uid()
    OR (workspace_id IS NOT NULL AND public.is_workspace_member(workspace_id, ARRAY['owner','admin']))
  );

DROP POLICY IF EXISTS "View slides of accessible presentations" ON public.presentation_slides;
CREATE POLICY "View slides of accessible presentations" ON public.presentation_slides FOR SELECT
  USING (public.can_access_presentation(presentation_id, FALSE));

DROP POLICY IF EXISTS "Edit slides of editable presentations" ON public.presentation_slides;
CREATE POLICY "Edit slides of editable presentations" ON public.presentation_slides FOR ALL
  TO authenticated
  USING (public.can_access_presentation(presentation_id, TRUE))
  WITH CHECK (public.can_access_presentation(presentation_id, TRUE));

DROP POLICY IF EXISTS "View elements of accessible slides" ON public.slide_elements;
CREATE POLICY "View elements of accessible slides" ON public.slide_elements FOR SELECT
  USING (EXISTS (
    SELECT 1 FROM public.presentation_slides s
    WHERE s.id = slide_elements.slide_id AND public.can_access_presentation(s.presentation_id, FALSE)
  ));

DROP POLICY IF EXISTS "Edit elements of editable slides" ON public.slide_elements;
CREATE POLICY "Edit elements of editable slides" ON public.slide_elements FOR ALL
  TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.presentation_slides s
    WHERE s.id = slide_elements.slide_id AND public.can_access_presentation(s.presentation_id, TRUE)
  ))
  WITH CHECK (EXISTS (
    SELECT 1 FROM public.presentation_slides s
    WHERE s.id = slide_elements.slide_id AND public.can_access_presentation(s.presentation_id, TRUE)
  ));

DROP POLICY IF EXISTS "Manage presentation assets" ON public.presentation_assets;
CREATE POLICY "Manage presentation assets" ON public.presentation_assets FOR ALL
  TO authenticated
  USING (public.can_access_presentation(presentation_id, TRUE))
  WITH CHECK (public.can_access_presentation(presentation_id, TRUE));

DROP POLICY IF EXISTS "View presentation versions" ON public.presentation_versions;
CREATE POLICY "View presentation versions" ON public.presentation_versions FOR SELECT
  TO authenticated
  USING (public.can_access_presentation(presentation_id, FALSE));

DROP POLICY IF EXISTS "Create presentation versions" ON public.presentation_versions;
CREATE POLICY "Create presentation versions" ON public.presentation_versions FOR INSERT
  TO authenticated
  WITH CHECK (public.can_access_presentation(presentation_id, TRUE));

-- TEMPLATES, FAVOURITES, COPIES
DROP POLICY IF EXISTS "Public or own templates viewable" ON public.templates;
CREATE POLICY "Public or own templates viewable" ON public.templates FOR SELECT
  USING (is_public = TRUE OR creator_id = auth.uid());

DROP POLICY IF EXISTS "Authenticated users create templates" ON public.templates;
CREATE POLICY "Authenticated users create templates" ON public.templates FOR INSERT
  TO authenticated
  WITH CHECK (creator_id = auth.uid());

DROP POLICY IF EXISTS "Creators manage own templates" ON public.templates;
CREATE POLICY "Creators manage own templates" ON public.templates FOR UPDATE
  TO authenticated
  USING (creator_id = auth.uid());

DROP POLICY IF EXISTS "Creators delete own templates" ON public.templates;
CREATE POLICY "Creators delete own templates" ON public.templates FOR DELETE
  TO authenticated
  USING (creator_id = auth.uid());

DROP POLICY IF EXISTS "Users manage own template favourites" ON public.template_favourites;
CREATE POLICY "Users manage own template favourites" ON public.template_favourites FOR ALL
  TO authenticated
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());

DROP POLICY IF EXISTS "Users track own template copies" ON public.template_copies;
CREATE POLICY "Users track own template copies" ON public.template_copies FOR ALL
  TO authenticated
  USING (copied_by = auth.uid())
  WITH CHECK (copied_by = auth.uid());

-- COLLECTIONS & COLLECTION SONGS
DROP POLICY IF EXISTS "Public or workspace collections viewable" ON public.collections;
CREATE POLICY "Public or workspace collections viewable" ON public.collections FOR SELECT
  USING (
    is_public = TRUE
    OR created_by = auth.uid()
    OR (workspace_id IS NOT NULL AND public.is_workspace_member(workspace_id))
  );

DROP POLICY IF EXISTS "Authenticated users manage own or workspace collections" ON public.collections;
CREATE POLICY "Authenticated users manage own or workspace collections" ON public.collections FOR ALL
  TO authenticated
  USING (
    created_by = auth.uid()
    OR (workspace_id IS NOT NULL AND public.is_workspace_member(workspace_id, ARRAY['owner','admin','editor']))
  )
  WITH CHECK (
    created_by = auth.uid()
    AND (workspace_id IS NULL OR public.is_workspace_member(workspace_id, ARRAY['owner','admin','editor']))
  );

DROP POLICY IF EXISTS "View collection songs if collection accessible" ON public.collection_songs;
CREATE POLICY "View collection songs if collection accessible" ON public.collection_songs FOR SELECT
  USING (EXISTS (
    SELECT 1 FROM public.collections c WHERE c.id = collection_songs.collection_id
      AND (c.is_public = TRUE OR c.created_by = auth.uid() OR (c.workspace_id IS NOT NULL AND public.is_workspace_member(c.workspace_id)))
  ));

DROP POLICY IF EXISTS "Manage collection songs if collection editable" ON public.collection_songs;
CREATE POLICY "Manage collection songs if collection editable" ON public.collection_songs FOR ALL
  TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.collections c WHERE c.id = collection_songs.collection_id
      AND (c.created_by = auth.uid() OR (c.workspace_id IS NOT NULL AND public.is_workspace_member(c.workspace_id, ARRAY['owner','admin','editor'])))
  ))
  WITH CHECK (EXISTS (
    SELECT 1 FROM public.collections c WHERE c.id = collection_songs.collection_id
      AND (c.created_by = auth.uid() OR (c.workspace_id IS NOT NULL AND public.is_workspace_member(c.workspace_id, ARRAY['owner','admin','editor'])))
  ));

-- SHARED LINKS & INVITATIONS
DROP POLICY IF EXISTS "Creators manage shared links" ON public.shared_links;
CREATE POLICY "Creators manage shared links" ON public.shared_links FOR ALL
  TO authenticated
  USING (created_by = auth.uid())
  WITH CHECK (created_by = auth.uid());

-- RPC for resolving an active non-revoked shared link safely without listing all tokens
CREATE OR REPLACE FUNCTION public.resolve_shared_link(link_token TEXT)
RETURNS TABLE (
  id UUID,
  resource_type TEXT,
  resource_id UUID,
  permission TEXT,
  created_by UUID
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  UPDATE public.shared_links
  SET access_count = access_count + 1,
      last_accessed_at = NOW()
  WHERE token = link_token AND is_revoked = FALSE;

  RETURN QUERY
  SELECT sl.id, sl.resource_type, sl.resource_id, sl.permission, sl.created_by
  FROM public.shared_links sl
  WHERE sl.token = link_token AND sl.is_revoked = FALSE;
END;
$$;

DROP POLICY IF EXISTS "Inviters and invitees view invitations" ON public.invitations;
CREATE POLICY "Inviters and invitees view invitations" ON public.invitations FOR SELECT
  TO authenticated
  USING (
    invited_by = auth.uid()
    OR accepted_by = auth.uid()
    OR LOWER(invited_email) = LOWER(COALESCE((SELECT email FROM public.profiles WHERE id = auth.uid()), ''))
    OR (workspace_id IS NOT NULL AND public.is_workspace_member(workspace_id, ARRAY['owner','admin']))
  );

DROP POLICY IF EXISTS "Workspace admins or presentation owners create invitations" ON public.invitations;
CREATE POLICY "Workspace admins or presentation owners create invitations" ON public.invitations FOR INSERT
  TO authenticated
  WITH CHECK (
    invited_by = auth.uid()
    AND (
      (workspace_id IS NOT NULL AND public.is_workspace_member(workspace_id, ARRAY['owner','admin']))
      OR (presentation_id IS NOT NULL AND public.can_access_presentation(presentation_id, TRUE))
    )
  );

DROP POLICY IF EXISTS "Inviters or invitees update invitations" ON public.invitations;
CREATE POLICY "Inviters or invitees update invitations" ON public.invitations FOR UPDATE
  TO authenticated
  USING (
    invited_by = auth.uid()
    OR LOWER(invited_email) = LOWER(COALESCE((SELECT email FROM public.profiles WHERE id = auth.uid()), ''))
    OR (workspace_id IS NOT NULL AND public.is_workspace_member(workspace_id, ARRAY['owner','admin']))
  );

-- COLLABORATION SESSIONS, COMMENTS, ACTIVITY LOGS, NOTIFICATIONS
DROP POLICY IF EXISTS "Authenticated users manage collaboration sessions on accessible resources" ON public.collaboration_sessions;
CREATE POLICY "Authenticated users manage collaboration sessions on accessible resources" ON public.collaboration_sessions FOR ALL
  TO authenticated
  USING (
    user_id = auth.uid()
    OR (resource_type = 'presentation' AND public.can_access_presentation(resource_id, FALSE))
    OR (resource_type = 'workspace' AND public.is_workspace_member(resource_id))
  )
  WITH CHECK (user_id = auth.uid());

DROP POLICY IF EXISTS "View comments on accessible resources" ON public.comments;
CREATE POLICY "View comments on accessible resources" ON public.comments FOR SELECT
  TO authenticated
  USING (
    author_id = auth.uid()
    OR (resource_type = 'presentation' AND public.can_access_presentation(resource_id, FALSE))
    OR (resource_type = 'workspace' AND public.is_workspace_member(resource_id))
    OR resource_type = 'song'
  );

DROP POLICY IF EXISTS "Authenticated users post comments" ON public.comments;
CREATE POLICY "Authenticated users post comments" ON public.comments FOR INSERT
  TO authenticated
  WITH CHECK (author_id = auth.uid());

DROP POLICY IF EXISTS "Authors edit or resolve own comments" ON public.comments;
CREATE POLICY "Authors edit or resolve own comments" ON public.comments FOR UPDATE
  TO authenticated
  USING (author_id = auth.uid());

DROP POLICY IF EXISTS "Workspace members view activity logs" ON public.activity_logs;
CREATE POLICY "Workspace members view activity logs" ON public.activity_logs FOR SELECT
  TO authenticated
  USING (
    actor_id = auth.uid()
    OR (workspace_id IS NOT NULL AND public.is_workspace_member(workspace_id))
  );

DROP POLICY IF EXISTS "Authenticated users insert activity logs" ON public.activity_logs;
CREATE POLICY "Authenticated users insert activity logs" ON public.activity_logs FOR INSERT
  TO authenticated
  WITH CHECK (actor_id = auth.uid());

DROP POLICY IF EXISTS "Users manage own notifications" ON public.notifications;
CREATE POLICY "Users manage own notifications" ON public.notifications FOR ALL
  TO authenticated
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());

-- Enable Realtime on collaborative tables (safe idempotent block)
DO $$
BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.presentations;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
DO $$
BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.presentation_slides;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
DO $$
BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.slide_elements;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
DO $$
BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.comments;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
DO $$
BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.notifications;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
DO $$
BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.lyric_sections;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
