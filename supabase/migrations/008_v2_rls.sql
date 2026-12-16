-- LyricalChurch Version 2 RLS Policies

ALTER TABLE public.bible_chapters ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bible_notes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.journal_categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.christian_quotes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.master_slide_templates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.presentation_animations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.background_assets ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Anyone can view bible chapters" ON public.bible_chapters;
CREATE POLICY "Anyone can view bible chapters" ON public.bible_chapters FOR SELECT USING (TRUE);

DROP POLICY IF EXISTS "Users manage own bible notes" ON public.bible_notes;
CREATE POLICY "Users manage own bible notes" ON public.bible_notes FOR ALL TO authenticated
  USING (user_id = auth.uid() OR is_private = FALSE)
  WITH CHECK (user_id = auth.uid());

DROP POLICY IF EXISTS "Users manage own journal categories" ON public.journal_categories;
CREATE POLICY "Users manage own journal categories" ON public.journal_categories FOR ALL TO authenticated
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());

DROP POLICY IF EXISTS "Public or own christian quotes viewable" ON public.christian_quotes;
CREATE POLICY "Public or own christian quotes viewable" ON public.christian_quotes FOR SELECT
  USING (is_public = TRUE OR created_by = auth.uid());

DROP POLICY IF EXISTS "Authenticated users manage own christian quotes" ON public.christian_quotes;
CREATE POLICY "Authenticated users manage own christian quotes" ON public.christian_quotes FOR ALL TO authenticated
  USING (created_by = auth.uid())
  WITH CHECK (created_by = auth.uid());

DROP POLICY IF EXISTS "View public, own, or workspace master slide templates" ON public.master_slide_templates;
CREATE POLICY "View public, own, or workspace master slide templates" ON public.master_slide_templates FOR SELECT
  USING (
    is_public = TRUE
    OR owner_id = auth.uid()
    OR (workspace_id IS NOT NULL AND public.is_workspace_member(workspace_id))
  );

DROP POLICY IF EXISTS "Manage own or workspace master slide templates" ON public.master_slide_templates;
CREATE POLICY "Manage own or workspace master slide templates" ON public.master_slide_templates FOR ALL TO authenticated
  USING (
    owner_id = auth.uid()
    OR (workspace_id IS NOT NULL AND public.is_workspace_member(workspace_id, ARRAY['owner','admin','editor']))
  )
  WITH CHECK (
    owner_id = auth.uid()
    OR (workspace_id IS NOT NULL AND public.is_workspace_member(workspace_id, ARRAY['owner','admin','editor']))
  );

DROP POLICY IF EXISTS "View presentation animations" ON public.presentation_animations;
CREATE POLICY "View presentation animations" ON public.presentation_animations FOR SELECT
  USING (EXISTS (
    SELECT 1 FROM public.presentation_slides s
    WHERE s.id = presentation_animations.slide_id AND public.can_access_presentation(s.presentation_id, FALSE)
  ));

DROP POLICY IF EXISTS "Edit presentation animations" ON public.presentation_animations;
CREATE POLICY "Edit presentation animations" ON public.presentation_animations FOR ALL TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.presentation_slides s
    WHERE s.id = presentation_animations.slide_id AND public.can_access_presentation(s.presentation_id, TRUE)
  ))
  WITH CHECK (EXISTS (
    SELECT 1 FROM public.presentation_slides s
    WHERE s.id = presentation_animations.slide_id AND public.can_access_presentation(s.presentation_id, TRUE)
  ));

DROP POLICY IF EXISTS "View builtin, own, or workspace background assets" ON public.background_assets;
CREATE POLICY "View builtin, own, or workspace background assets" ON public.background_assets FOR SELECT
  USING (
    is_builtin = TRUE
    OR owner_id = auth.uid()
    OR (workspace_id IS NOT NULL AND public.is_workspace_member(workspace_id))
  );

DROP POLICY IF EXISTS "Manage own or workspace background assets" ON public.background_assets;
CREATE POLICY "Manage own or workspace background assets" ON public.background_assets FOR ALL TO authenticated
  USING (
    owner_id = auth.uid()
    OR (workspace_id IS NOT NULL AND public.is_workspace_member(workspace_id, ARRAY['owner','admin','editor']))
  )
  WITH CHECK (
    owner_id = auth.uid()
    OR (workspace_id IS NOT NULL AND public.is_workspace_member(workspace_id, ARRAY['owner','admin','editor']))
  );
