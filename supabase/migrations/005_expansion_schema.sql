-- LyricalChurch Feature Expansion Schema (Additive Migration)
-- Adds: Complete 66-book Bible structure, translations, bookmarks, highlights,
-- cross-references, reading plans/history, personal Bible journal, expanded
-- presentation layer/overlay/mask/glow fields, Worship Service Planner,
-- and Live Presentation remote/stage control state.

-- 1. BIBLE TRANSLATIONS, BOOKS (66), VERSES, CROSS-REFERENCES
CREATE TABLE IF NOT EXISTS public.bible_translations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  language TEXT NOT NULL DEFAULT 'English',
  license_type TEXT NOT NULL DEFAULT 'Public Domain',
  copyright_attribution TEXT NOT NULL DEFAULT '',
  is_public_domain BOOLEAN NOT NULL DEFAULT TRUE,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.bible_books (
  id INT PRIMARY KEY,
  testament TEXT NOT NULL CHECK (testament IN ('OT', 'NT')),
  name TEXT UNIQUE NOT NULL,
  slug TEXT UNIQUE NOT NULL,
  abbreviation TEXT NOT NULL,
  chapter_count INT NOT NULL,
  sort_order INT NOT NULL
);

CREATE TABLE IF NOT EXISTS public.bible_verses (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  translation_id UUID NOT NULL REFERENCES public.bible_translations(id) ON DELETE CASCADE,
  book_id INT NOT NULL REFERENCES public.bible_books(id) ON DELETE CASCADE,
  chapter INT NOT NULL,
  verse INT NOT NULL,
  text TEXT NOT NULL,
  UNIQUE (translation_id, book_id, chapter, verse)
);

CREATE INDEX IF NOT EXISTS idx_bible_verses_lookup
  ON public.bible_verses(translation_id, book_id, chapter, verse);

CREATE INDEX IF NOT EXISTS idx_bible_verses_fts
  ON public.bible_verses USING GIN (to_tsvector('english', text));

CREATE TABLE IF NOT EXISTS public.bible_cross_references (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  from_book_id INT NOT NULL REFERENCES public.bible_books(id) ON DELETE CASCADE,
  from_chapter INT NOT NULL,
  from_verse INT NOT NULL,
  to_book_id INT NOT NULL REFERENCES public.bible_books(id) ON DELETE CASCADE,
  to_chapter INT NOT NULL,
  to_verse_start INT NOT NULL,
  to_verse_end INT,
  relevance_note TEXT DEFAULT ''
);

-- 2. BIBLE BOOKMARKS, HIGHLIGHTS, JOURNAL, READING PLANS & HISTORY
CREATE TABLE IF NOT EXISTS public.bible_bookmarks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  translation_code TEXT NOT NULL DEFAULT 'KJV',
  book_id INT NOT NULL REFERENCES public.bible_books(id) ON DELETE CASCADE,
  chapter INT NOT NULL,
  verse INT,
  label TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, translation_code, book_id, chapter, verse)
);

CREATE TABLE IF NOT EXISTS public.bible_highlights (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  translation_code TEXT NOT NULL DEFAULT 'KJV',
  book_id INT NOT NULL REFERENCES public.bible_books(id) ON DELETE CASCADE,
  chapter INT NOT NULL,
  verse INT NOT NULL,
  color TEXT NOT NULL DEFAULT '#8B5CF6',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, translation_code, book_id, chapter, verse)
);

CREATE TABLE IF NOT EXISTS public.bible_journal_entries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  body TEXT NOT NULL DEFAULT '',
  entry_type TEXT NOT NULL DEFAULT 'reflection' CHECK (
    entry_type IN ('reflection', 'prayer', 'sermon_note', 'study')
  ),
  book_id INT REFERENCES public.bible_books(id) ON DELETE SET NULL,
  chapter INT,
  verse_start INT,
  verse_end INT,
  tags TEXT[] NOT NULL DEFAULT '{}',
  is_private BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

DROP TRIGGER IF EXISTS trg_bible_journal_updated_at ON public.bible_journal_entries;
CREATE TRIGGER trg_bible_journal_updated_at BEFORE UPDATE ON public.bible_journal_entries
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.bible_reading_plans (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  slug TEXT UNIQUE NOT NULL,
  title TEXT NOT NULL,
  description TEXT DEFAULT '',
  duration_days INT NOT NULL DEFAULT 30,
  schedule JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.bible_reading_progress (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  plan_id UUID REFERENCES public.bible_reading_plans(id) ON DELETE CASCADE,
  book_id INT NOT NULL REFERENCES public.bible_books(id) ON DELETE CASCADE,
  chapter INT NOT NULL,
  completed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, plan_id, book_id, chapter)
);

CREATE TABLE IF NOT EXISTS public.bible_reading_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  translation_code TEXT NOT NULL DEFAULT 'KJV',
  book_id INT NOT NULL REFERENCES public.bible_books(id) ON DELETE CASCADE,
  chapter INT NOT NULL,
  visited_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.bible_verse_collections (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  description TEXT DEFAULT '',
  is_private BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.bible_verse_collection_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  collection_id UUID NOT NULL REFERENCES public.bible_verse_collections(id) ON DELETE CASCADE,
  book_id INT NOT NULL REFERENCES public.bible_books(id) ON DELETE CASCADE,
  chapter INT NOT NULL,
  verse_start INT NOT NULL,
  verse_end INT,
  translation_code TEXT NOT NULL DEFAULT 'KJV',
  note TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3. EXPAND PRESENTATIONS & SLIDE ELEMENTS FOR ADVANCED LAYERS, MASKS, GLOW, CONTENT TYPES
ALTER TABLE public.presentations
  ADD COLUMN IF NOT EXISTS content_category TEXT NOT NULL DEFAULT 'worship_lyrics'
  CHECK (content_category IN (
    'worship_lyrics', 'bible_verse', 'bible_passage', 'christian_quotation',
    'prayer_slide', 'sermon_notes', 'reflection', 'announcement', 'event_info'
  ));

ALTER TABLE public.slide_elements
  ADD COLUMN IF NOT EXISTS group_id TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS blend_mode TEXT NOT NULL DEFAULT 'normal',
  ADD COLUMN IF NOT EXISTS mask_shape TEXT NOT NULL DEFAULT 'none',
  ADD COLUMN IF NOT EXISTS crop_config JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS filter_config JSONB NOT NULL DEFAULT '{"brightness":100,"contrast":100,"saturation":100,"blur":0}'::jsonb,
  ADD COLUMN IF NOT EXISTS glow_config JSONB NOT NULL DEFAULT '{"enabled":false,"color":"#C4A5FF","blur":16}'::jsonb;

-- Allow video and decorative_graphic element types in slide_elements
ALTER TABLE public.slide_elements DROP CONSTRAINT IF EXISTS slide_elements_element_type_check;
ALTER TABLE public.slide_elements
  ADD CONSTRAINT slide_elements_element_type_check
  CHECK (element_type IN ('text', 'image', 'shape', 'logo', 'video', 'decorative_graphic', 'metadata_tag'));

-- 4. WORSHIP SERVICE PLANNER
CREATE TABLE IF NOT EXISTS public.service_plans (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID REFERENCES public.workspaces(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  service_date DATE,
  occasion TEXT DEFAULT 'Sunday Worship',
  notes TEXT DEFAULT '',
  created_by UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

DROP TRIGGER IF EXISTS trg_service_plans_updated_at ON public.service_plans;
CREATE TRIGGER trg_service_plans_updated_at BEFORE UPDATE ON public.service_plans
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.service_plan_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  service_plan_id UUID NOT NULL REFERENCES public.service_plans(id) ON DELETE CASCADE,
  item_type TEXT NOT NULL CHECK (
    item_type IN (
      'welcome', 'opening_prayer', 'praise_song', 'worship_song',
      'bible_reading', 'sermon_slides', 'announcements', 'closing_prayer', 'custom'
    )
  ),
  title TEXT NOT NULL,
  sort_order INT NOT NULL DEFAULT 0,
  duration_minutes INT NOT NULL DEFAULT 5,
  song_id UUID REFERENCES public.songs(id) ON DELETE SET NULL,
  presentation_id UUID REFERENCES public.presentations(id) ON DELETE SET NULL,
  bible_reference TEXT DEFAULT '',
  assigned_to TEXT DEFAULT '',
  notes TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 5. LIVE PRESENTATION REMOTE CONTROL & STAGE DISPLAY STATE
CREATE TABLE IF NOT EXISTS public.live_presentation_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  presentation_id UUID NOT NULL REFERENCES public.presentations(id) ON DELETE CASCADE,
  host_user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  remote_code TEXT UNIQUE NOT NULL DEFAULT upper(substr(encode(gen_random_bytes(4), 'hex'), 1, 6)),
  current_slide_index INT NOT NULL DEFAULT 0,
  is_blackout BOOLEAN NOT NULL DEFAULT FALSE,
  countdown_seconds_remaining INT NOT NULL DEFAULT 0,
  countdown_running BOOLEAN NOT NULL DEFAULT FALSE,
  stage_message TEXT DEFAULT '',
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

DROP TRIGGER IF EXISTS trg_live_sessions_updated_at ON public.live_presentation_sessions;
CREATE TRIGGER trg_live_sessions_updated_at BEFORE UPDATE ON public.live_presentation_sessions
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 6. SEED ALL 66 BOOKS OF THE BIBLE + KJV & WEB TRANSLATION METADATA
INSERT INTO public.bible_translations (code, name, language, license_type, copyright_attribution, is_public_domain)
VALUES
  ('KJV', 'King James Version (1769)', 'English', 'Public Domain', 'Public Domain (Crown copyright applies only inside UK; Public Domain worldwide)', TRUE),
  ('WEB', 'World English Bible', 'English', 'Public Domain', 'Public Domain — dedicated freely to the public domain by eBible.org', TRUE),
  ('ASV', 'American Standard Version (1901)', 'English', 'Public Domain', 'Public Domain (1901)', TRUE)
ON CONFLICT (code) DO NOTHING;

INSERT INTO public.bible_books (id, testament, name, slug, abbreviation, chapter_count, sort_order) VALUES
  (1,'OT','Genesis','genesis','Gen',50,1),
  (2,'OT','Exodus','exodus','Exod',40,2),
  (3,'OT','Leviticus','leviticus','Lev',27,3),
  (4,'OT','Numbers','numbers','Num',36,4),
  (5,'OT','Deuteronomy','deuteronomy','Deut',34,5),
  (6,'OT','Joshua','joshua','Josh',24,6),
  (7,'OT','Judges','judges','Judg',21,7),
  (8,'OT','Ruth','ruth','Ruth',4,8),
  (9,'OT','1 Samuel','1-samuel','1Sam',31,9),
  (10,'OT','2 Samuel','2-samuel','2Sam',24,10),
  (11,'OT','1 Kings','1-kings','1Kgs',22,11),
  (12,'OT','2 Kings','2-kings','2Kgs',25,12),
  (13,'OT','1 Chronicles','1-chronicles','1Chr',29,13),
  (14,'OT','2 Chronicles','2-chronicles','2Chr',36,14),
  (15,'OT','Ezra','ezra','Ezra',10,15),
  (16,'OT','Nehemiah','nehemiah','Neh',13,16),
  (17,'OT','Esther','esther','Esth',10,17),
  (18,'OT','Job','job','Job',42,18),
  (19,'OT','Psalms','psalms','Ps',150,19),
  (20,'OT','Proverbs','proverbs','Prov',31,20),
  (21,'OT','Ecclesiastes','ecclesiastes','Eccl',12,21),
  (22,'OT','Song of Solomon','song-of-solomon','Song',8,22),
  (23,'OT','Isaiah','isaiah','Isa',66,23),
  (24,'OT','Jeremiah','jeremiah','Jer',52,24),
  (25,'OT','Lamentations','lamentations','Lam',5,25),
  (26,'OT','Ezekiel','ezekiel','Ezek',48,26),
  (27,'OT','Daniel','daniel','Dan',12,27),
  (28,'OT','Hosea','hosea','Hos',14,28),
  (29,'OT','Joel','joel','Joel',3,29),
  (30,'OT','Amos','amos','Amos',9,30),
  (31,'OT','Obadiah','obadiah','Obad',1,31),
  (32,'OT','Jonah','jonah','Jonah',4,32),
  (33,'OT','Micah','micah','Mic',7,33),
  (34,'OT','Nahum','nahum','Nah',3,34),
  (35,'OT','Habakkuk','habakkuk','Hab',3,35),
  (36,'OT','Zephaniah','zephaniah','Zeph',3,36),
  (37,'OT','Haggai','haggai','Hag',2,37),
  (38,'OT','Zechariah','zechariah','Zech',14,38),
  (39,'OT','Malachi','malachi','Mal',4,39),
  (40,'NT','Matthew','matthew','Matt',28,40),
  (41,'NT','Mark','mark','Mark',16,41),
  (42,'NT','Luke','luke','Luke',24,42),
  (43,'NT','John','john','John',21,43),
  (44,'NT','Acts','acts','Acts',28,44),
  (45,'NT','Romans','romans','Rom',16,45),
  (46,'NT','1 Corinthians','1-corinthians','1Cor',16,46),
  (47,'NT','2 Corinthians','2-corinthians','2Cor',13,47),
  (48,'NT','Galatians','galatians','Gal',6,48),
  (49,'NT','Ephesians','ephesians','Eph',6,49),
  (50,'NT','Philippians','philippians','Phil',4,50),
  (51,'NT','Colossians','colossians','Col',4,51),
  (52,'NT','1 Thessalonians','1-thessalonians','1Thess',5,52),
  (53,'NT','2 Thessalonians','2-thessalonians','2Thess',3,53),
  (54,'NT','1 Timothy','1-timothy','1Tim',6,54),
  (55,'NT','2 Timothy','2-timothy','2Tim',4,55),
  (56,'NT','Titus','titus','Titus',3,56),
  (57,'NT','Philemon','philemon','Phlm',1,57),
  (58,'NT','Hebrews','hebrews','Heb',13,58),
  (59,'NT','James','james','Jas',5,59),
  (60,'NT','1 Peter','1-peter','1Pet',5,60),
  (61,'NT','2 Peter','2-peter','2Pet',3,61),
  (62,'NT','1 John','1-john','1John',5,62),
  (63,'NT','2 John','2-john','2John',1,63),
  (64,'NT','3 John','3-john','3John',1,64),
  (65,'NT','Jude','jude','Jude',1,65),
  (66,'NT','Revelation','revelation','Rev',22,66)
ON CONFLICT (id) DO NOTHING;
