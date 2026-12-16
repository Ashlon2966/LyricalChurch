-- LyricalChurch Version 2 Extensions (Additive & Reversible Migration)
-- Adds: bible_chapters, bible_notes, journal_categories, christian_quotes,
-- master_slide_templates, presentation_animations, background_assets

-- 1. BIBLE CHAPTERS & VERSE MARGIN NOTES
CREATE TABLE IF NOT EXISTS public.bible_chapters (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  book_id INT NOT NULL REFERENCES public.bible_books(id) ON DELETE CASCADE,
  chapter_number INT NOT NULL,
  verse_count INT NOT NULL DEFAULT 0,
  summary TEXT DEFAULT '',
  UNIQUE (book_id, chapter_number)
);

CREATE TABLE IF NOT EXISTS public.bible_notes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  translation_code TEXT NOT NULL DEFAULT 'KJV',
  book_id INT NOT NULL REFERENCES public.bible_books(id) ON DELETE CASCADE,
  chapter INT NOT NULL,
  verse_start INT NOT NULL,
  verse_end INT,
  note_text TEXT NOT NULL DEFAULT '',
  tags TEXT[] NOT NULL DEFAULT '{}',
  is_private BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_bible_notes_user ON public.bible_notes(user_id, book_id, chapter);

DROP TRIGGER IF EXISTS trg_bible_notes_updated_at ON public.bible_notes;
CREATE TRIGGER trg_bible_notes_updated_at BEFORE UPDATE ON public.bible_notes
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 2. JOURNAL CATEGORIES
CREATE TABLE IF NOT EXISTS public.journal_categories (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  color TEXT NOT NULL DEFAULT '#7041A5',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, name)
);

ALTER TABLE public.bible_journal_entries
  ADD COLUMN IF NOT EXISTS category_id UUID REFERENCES public.journal_categories(id) ON DELETE SET NULL;

-- 3. CHRISTIAN QUOTATION LIBRARY
CREATE TABLE IF NOT EXISTS public.christian_quotes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  quote_text TEXT NOT NULL,
  author TEXT NOT NULL,
  source TEXT DEFAULT '',
  category TEXT NOT NULL DEFAULT 'Faith & Grace',
  language TEXT NOT NULL DEFAULT 'English',
  tags TEXT[] NOT NULL DEFAULT '{}',
  is_public BOOLEAN NOT NULL DEFAULT TRUE,
  created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 4. MASTER SLIDE LAYOUTS, PRESENTATION ANIMATIONS & BACKGROUND GENERATOR ASSETS
CREATE TABLE IF NOT EXISTS public.master_slide_templates (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID REFERENCES public.workspaces(id) ON DELETE CASCADE,
  owner_id UUID REFERENCES public.profiles(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'Worship Lyrics',
  layout_config JSONB NOT NULL DEFAULT '{}'::jsonb,
  is_public BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

DROP TRIGGER IF EXISTS trg_master_slides_updated_at ON public.master_slide_templates;
CREATE TRIGGER trg_master_slides_updated_at BEFORE UPDATE ON public.master_slide_templates
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.presentation_animations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  slide_id UUID NOT NULL REFERENCES public.presentation_slides(id) ON DELETE CASCADE,
  element_id UUID REFERENCES public.slide_elements(id) ON DELETE CASCADE,
  phase TEXT NOT NULL DEFAULT 'entry' CHECK (phase IN ('entry', 'exit', 'emphasis')),
  animation_type TEXT NOT NULL DEFAULT 'fade_in',
  start_ms INT NOT NULL DEFAULT 0,
  duration_ms INT NOT NULL DEFAULT 500,
  delay_ms INT NOT NULL DEFAULT 0,
  easing TEXT NOT NULL DEFAULT 'ease-out',
  sort_order INT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.background_assets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id UUID REFERENCES public.profiles(id) ON DELETE CASCADE,
  workspace_id UUID REFERENCES public.workspaces(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'Gradient',
  config JSONB NOT NULL DEFAULT '{}'::jsonb,
  thumbnail_url TEXT DEFAULT '',
  is_builtin BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Add BBE (Bible in Basic English - US Public Domain due to 1965 notice omission) translation metadata
INSERT INTO public.bible_translations (code, name, language, license_type, copyright_attribution, is_public_domain)
VALUES
  ('BBE', 'Bible in Basic English (1949/1965)', 'English', 'Public Domain (US)', 'Public Domain in the United States (1965 notice omission); verify local copyright outside the US', TRUE)
ON CONFLICT (code) DO UPDATE SET
  license_type = EXCLUDED.license_type,
  copyright_attribution = EXCLUDED.copyright_attribution;

-- Seed default Reading Plans
INSERT INTO public.bible_reading_plans (slug, title, description, duration_days, schedule)
VALUES
  ('7-day-psalms-peace', '7-Day Psalms of Peace & Worship', 'Seven foundational Psalms for prayer, thanksgiving, and sanctuary meditation.', 7, '[{"day":1,"ref":"Psalm 23","bookId":19,"chapter":23},{"day":2,"ref":"Psalm 27","bookId":19,"chapter":27},{"day":3,"ref":"Psalm 46","bookId":19,"chapter":46},{"day":4,"ref":"Psalm 91","bookId":19,"chapter":91},{"day":5,"ref":"Psalm 100","bookId":19,"chapter":100},{"day":6,"ref":"Psalm 103","bookId":19,"chapter":103},{"day":7,"ref":"Psalm 150","bookId":19,"chapter":150}]'::jsonb),
  ('30-day-gospel-john', '30-Day Gospel of John & Letters', 'Walk through the Gospel of John and letters of love and grace.', 30, '[{"day":1,"ref":"John 1","bookId":43,"chapter":1},{"day":2,"ref":"John 3","bookId":43,"chapter":3},{"day":3,"ref":"John 4","bookId":43,"chapter":4},{"day":4,"ref":"John 10","bookId":43,"chapter":10},{"day":5,"ref":"John 14","bookId":43,"chapter":14},{"day":6,"ref":"John 15","bookId":43,"chapter":15},{"day":7,"ref":"John 17","bookId":43,"chapter":17}]'::jsonb),
  ('90-day-new-testament', '90-Day New Testament Journey', 'Read through the Gospels, Acts, Epistles, and Revelation in 90 days.', 90, '[{"day":1,"ref":"Matthew 1","bookId":40,"chapter":1},{"day":2,"ref":"Matthew 5","bookId":40,"chapter":5},{"day":3,"ref":"Luke 2","bookId":42,"chapter":2},{"day":4,"ref":"Acts 2","bookId":44,"chapter":2},{"day":5,"ref":"Romans 8","bookId":45,"chapter":8}]'::jsonb),
  ('365-day-whole-bible', '365-Day Whole Bible Plan', 'Genesis to Revelation across one year of daily Old and New Testament readings.', 365, '[{"day":1,"ref":"Genesis 1","bookId":1,"chapter":1},{"day":2,"ref":"Genesis 2","bookId":1,"chapter":2},{"day":3,"ref":"Psalm 1","bookId":19,"chapter":1}]'::jsonb)
ON CONFLICT (slug) DO NOTHING;
