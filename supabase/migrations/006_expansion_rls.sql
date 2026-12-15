-- LyricalChurch Feature Expansion RLS Policies

ALTER TABLE public.bible_translations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bible_books ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bible_verses ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bible_cross_references ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bible_bookmarks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bible_highlights ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bible_journal_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bible_reading_plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bible_reading_progress ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bible_reading_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bible_verse_collections ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bible_verse_collection_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.service_plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.service_plan_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.live_presentation_sessions ENABLE ROW LEVEL SECURITY;

-- Public scripture metadata & verses
CREATE POLICY "Anyone can view bible translations"
  ON public.bible_translations FOR SELECT USING (TRUE);

CREATE POLICY "Anyone can view bible books"
  ON public.bible_books FOR SELECT USING (TRUE);

CREATE POLICY "Anyone can view bible verses"
  ON public.bible_verses FOR SELECT USING (TRUE);

CREATE POLICY "Anyone can view cross references"
  ON public.bible_cross_references FOR SELECT USING (TRUE);

CREATE POLICY "Anyone can view reading plans"
  ON public.bible_reading_plans FOR SELECT USING (TRUE);

-- Strict user privacy for personal bookmarks, highlights, journal, reading progress & collections
CREATE POLICY "Users manage own bookmarks"
  ON public.bible_bookmarks FOR ALL TO authenticated
  USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());

CREATE POLICY "Users manage own highlights"
  ON public.bible_highlights FOR ALL TO authenticated
  USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());

CREATE POLICY "Users view own or explicitly shared journal entries"
  ON public.bible_journal_entries FOR SELECT TO authenticated
  USING (user_id = auth.uid() OR is_private = FALSE);

CREATE POLICY "Users manage own journal entries"
  ON public.bible_journal_entries FOR INSERT TO authenticated
  WITH CHECK (user_id = auth.uid());

CREATE POLICY "Users update own journal entries"
  ON public.bible_journal_entries FOR UPDATE TO authenticated
  USING (user_id = auth.uid());

CREATE POLICY "Users delete own journal entries"
  ON public.bible_journal_entries FOR DELETE TO authenticated
  USING (user_id = auth.uid());

CREATE POLICY "Users manage own reading progress"
  ON public.bible_reading_progress FOR ALL TO authenticated
  USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());

CREATE POLICY "Users manage own reading history"
  ON public.bible_reading_history FOR ALL TO authenticated
  USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());

CREATE POLICY "Users manage own verse collections"
  ON public.bible_verse_collections FOR ALL TO authenticated
  USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());

CREATE POLICY "Users manage own verse collection items"
  ON public.bible_verse_collection_items FOR ALL TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.bible_verse_collections c
    WHERE c.id = bible_verse_collection_items.collection_id AND c.user_id = auth.uid()
  ))
  WITH CHECK (EXISTS (
    SELECT 1 FROM public.bible_verse_collections c
    WHERE c.id = bible_verse_collection_items.collection_id AND c.user_id = auth.uid()
  ));

-- Service Plans
CREATE POLICY "View own or workspace service plans"
  ON public.service_plans FOR SELECT TO authenticated
  USING (
    created_by = auth.uid()
    OR (workspace_id IS NOT NULL AND public.is_workspace_member(workspace_id))
  );

CREATE POLICY "Manage own or workspace service plans"
  ON public.service_plans FOR ALL TO authenticated
  USING (
    created_by = auth.uid()
    OR (workspace_id IS NOT NULL AND public.is_workspace_member(workspace_id, ARRAY['owner','admin','editor']))
  )
  WITH CHECK (
    created_by = auth.uid()
    AND (workspace_id IS NULL OR public.is_workspace_member(workspace_id, ARRAY['owner','admin','editor']))
  );

CREATE POLICY "View service plan items"
  ON public.service_plan_items FOR SELECT TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.service_plans sp
    WHERE sp.id = service_plan_items.service_plan_id
      AND (sp.created_by = auth.uid() OR (sp.workspace_id IS NOT NULL AND public.is_workspace_member(sp.workspace_id)))
  ));

CREATE POLICY "Manage service plan items"
  ON public.service_plan_items FOR ALL TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.service_plans sp
    WHERE sp.id = service_plan_items.service_plan_id
      AND (sp.created_by = auth.uid() OR (sp.workspace_id IS NOT NULL AND public.is_workspace_member(sp.workspace_id, ARRAY['owner','admin','editor'])))
  ))
  WITH CHECK (EXISTS (
    SELECT 1 FROM public.service_plans sp
    WHERE sp.id = service_plan_items.service_plan_id
      AND (sp.created_by = auth.uid() OR (sp.workspace_id IS NOT NULL AND public.is_workspace_member(sp.workspace_id, ARRAY['owner','admin','editor'])))
  ));

-- Live Presentation Remote Sessions
CREATE POLICY "View active live presentation sessions"
  ON public.live_presentation_sessions FOR SELECT
  USING (is_active = TRUE AND public.can_access_presentation(presentation_id, FALSE));

CREATE POLICY "Host manages live presentation sessions"
  ON public.live_presentation_sessions FOR ALL TO authenticated
  USING (host_user_id = auth.uid() OR public.can_access_presentation(presentation_id, TRUE))
  WITH CHECK (host_user_id = auth.uid() AND public.can_access_presentation(presentation_id, TRUE));

DO $$
BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.live_presentation_sessions;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
