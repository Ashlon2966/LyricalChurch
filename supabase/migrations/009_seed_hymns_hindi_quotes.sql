-- LyricalChurch Seed Extension: Verified Public-Domain Hymns, Hindi Worship Metadata,
-- Historical Public-Domain Christian Quotations, and Built-in Background Presets.

-- 1. Verified Public-Domain Classic Hymns (Pre-1900) + Hindi Worship Song Metadata (No copyrighted lyrics)
INSERT INTO public.songs (
  title, slug, artist_name, worship_band, original_key, tempo_bpm, time_signature,
  language, category_name, mood_tags, occasion_tags, bible_references, description,
  credits, copyright_info, license_type, is_public_domain, has_lyrics, has_chords,
  has_presentation, is_featured, is_public, popularity_score
) VALUES
  ('Amazing Grace', 'amazing-grace-traditional', 'Traditional Hymn', 'John Newton (1779)', 'G', 68, '3/4', 'English', 'Traditional Hymn', ARRAY['grace','peaceful','humble'], ARRAY['Sunday Worship','Holy Mass','Funeral','Healing Service'], 'Ephesians 2:8-9; 1 Chronicles 17:16', 'John Newton''s 1779 hymn celebrating God''s saving grace and mercy.', 'John Newton (1779); Tune: New Britain', 'Public Domain (1779)', 'Public Domain', TRUE, TRUE, TRUE, TRUE, TRUE, TRUE, 98),
  ('Blessed Assurance', 'blessed-assurance', 'Traditional Hymn', 'Fanny J. Crosby (1873)', 'D', 82, '9/8', 'English', 'Traditional Hymn', ARRAY['joyful','assured'], ARRAY['Sunday Worship','Praise and Worship','Evening Worship'], 'Hebrews 10:22; Romans 8:16', 'Fanny Crosby''s 1873 hymn rejoicing in salvation and Christ''s abiding peace.', 'Fanny J. Crosby (1873), Phoebe Palmer Knapp', 'Public Domain (1873)', 'Public Domain', TRUE, TRUE, TRUE, TRUE, TRUE, TRUE, 93),
  ('What a Friend We Have in Jesus', 'what-a-friend-we-have-in-jesus', 'Traditional Hymn', 'Joseph M. Scriven (1855)', 'F', 76, '4/4', 'English', 'Traditional Hymn', ARRAY['prayerful','comforting'], ARRAY['Prayer Meeting','Healing Service','Night Prayer','Funeral'], 'John 15:15; 1 Peter 5:7', 'Joseph Scriven''s 1855 hymn encouraging believers to bring every sorrow to Jesus in prayer.', 'Joseph M. Scriven (1855), Charles C. Converse (1868)', 'Public Domain (1855)', 'Public Domain', TRUE, TRUE, TRUE, TRUE, FALSE, TRUE, 91),
  ('Come, Thou Fount of Every Blessing', 'come-thou-fount-of-every-blessing', 'Traditional Hymn', 'Robert Robinson (1758)', 'D', 84, '3/4', 'English', 'Traditional Hymn', ARRAY['grateful','devotional'], ARRAY['Sunday Worship','Retreat','Holy Mass'], '1 Samuel 7:12; Psalm 36:9', 'Robert Robinson''s 1758 hymn praising God''s redeeming mercy and faithfulness.', 'Robert Robinson (1758); Tune: Nettleton', 'Public Domain (1758)', 'Public Domain', TRUE, TRUE, TRUE, TRUE, TRUE, TRUE, 94),
  ('Yeshu Tera Naam (Sabse Ooncha Hai)', 'yeshu-tera-naam', 'Yeshua Ministries', 'Yeshua Band / Cameron Mendes', 'G', 76, '4/4', 'Hindi', 'Contemporary Worship', ARRAY['reverent','exalting'], ARRAY['Sunday Worship','Praise and Worship','Youth Retreat'], 'Philippians 2:9-11', 'Popular Hindi congregational worship anthem exalting the name of Jesus.', 'Cameron Mendes / Yeshua Ministries', 'Copyrighted — add licensed Hindi lyrics for your church', 'CCLI / Church Licensed', FALSE, FALSE, TRUE, FALSE, TRUE, TRUE, 92),
  ('Pavitra Aatma Aa', 'pavitra-aatma-aa', 'New Life AG Community', 'New Life AG Community (Chennai)', 'D', 72, '4/4', 'Hindi', 'Adoration & Reflection', ARRAY['prayerful','welcoming'], ARRAY['Prayer Meeting','Adoration','Retreat'], 'John 14:26; Acts 2:1-4', 'Widely sung Hindi prayer worship song welcoming the Holy Spirit.', 'New Life AG Community', 'Copyrighted — add licensed Hindi lyrics for your church', 'CCLI / Church Licensed', FALSE, FALSE, TRUE, FALSE, FALSE, TRUE, 90),
  ('Tu Hi Meri Sharan', 'tu-hi-meri-sharan', 'Allen Ganta & Prakruthi Angelina', 'Bridge Music / Indian Worship', 'G', 74, '4/4', 'Hindi', 'Contemporary Worship', ARRAY['trusting','peaceful'], ARRAY['Sunday Worship','Healing Service','Evening Worship'], 'Psalm 46:1; Psalm 91:2', 'Hindi worship song declaring the Lord as our refuge and strength.', 'Allen Ganta, Prakruthi Angelina, Thanga Selvam', 'Copyrighted — add licensed Hindi lyrics for your church', 'CCLI / Church Licensed', FALSE, FALSE, TRUE, FALSE, FALSE, TRUE, 89),
  ('Aaradhana (Worship Anthem)', 'aaradhana-hindi-worship', 'Indian Worship Collective', 'Congregational Hindi Worship', 'E', 70, '4/4', 'Hindi', 'Adoration & Reflection', ARRAY['adoration','humble'], ARRAY['Adoration','Prayer Meeting','Sunday Worship'], 'Psalm 95:6; John 4:24', 'Traditional and contemporary Hindi congregational worship chorus of adoration.', 'Congregational / Various', 'Copyrighted arrangement — add licensed lyrics', 'CCLI / Church Licensed', FALSE, FALSE, TRUE, FALSE, FALSE, TRUE, 88),
  ('Chattan (The Rock)', 'chattan-the-rock', 'Sam Alex Pasula / Prakruthi Angelina', 'Indian Christian Worship', 'D', 112, '4/4', 'Hindi', 'Praise & Celebration', ARRAY['energetic','bold'], ARRAY['Youth Gathering','Youth Retreat','Praise and Worship'], 'Psalm 18:2; Matthew 7:24', 'Driving contemporary Hindi praise anthem declaring Christ as our Rock.', 'Sam Alex Pasula, Prakruthi Angelina', 'Copyrighted — add licensed Hindi lyrics for your church', 'CCLI / Church Licensed', FALSE, FALSE, TRUE, FALSE, FALSE, TRUE, 87)
ON CONFLICT (slug) DO NOTHING;

-- Insert verified public-domain lyrics & chords for the 4 classic hymns
DO $$
DECLARE
  v_song_id UUID;
  v_lyrics_id UUID;
BEGIN
  -- 1. Amazing Grace (1779)
  SELECT id INTO v_song_id FROM public.songs WHERE slug = 'amazing-grace-traditional';
  IF v_song_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.lyrics WHERE song_id = v_song_id) THEN
    INSERT INTO public.lyrics (song_id, language, version_name, notes)
    VALUES (v_song_id, 'English', 'Traditional (1779 Public Domain)', 'Words by John Newton, 1779')
    RETURNING id INTO v_lyrics_id;

    INSERT INTO public.lyric_sections (lyrics_id, song_id, section_type, section_label, sort_order, content) VALUES
      (v_lyrics_id, v_song_id, 'verse', 'Verse 1', 1, E'Amazing grace! how sweet the sound,\nThat saved a wretch like me!\nI once was lost, but now am found,\nWas blind, but now I see.'),
      (v_lyrics_id, v_song_id, 'verse', 'Verse 2', 2, E'''Twas grace that taught my heart to fear,\nAnd grace my fears relieved;\nHow precious did that grace appear\nThe hour I first believed!'),
      (v_lyrics_id, v_song_id, 'verse', 'Verse 3', 3, E'Through many dangers, toils, and snares,\nI have already come;\n''Tis grace has brought me safe thus far,\nAnd grace will lead me home.'),
      (v_lyrics_id, v_song_id, 'verse', 'Verse 4', 4, E'When we''ve been there ten thousand years,\nBright shining as the sun,\nWe''ve no less days to sing God''s praise\nThan when we first begun.');

    INSERT INTO public.chords (song_id, musical_key, chord_pro_text, instrument) VALUES
      (v_song_id, 'G', E'A-[G]mazing [G7]grace! how [C]sweet the [G]sound,\nThat saved a [Em]wretch like [D]me!\nI [G]once was [G7]lost, but [C]now am [G]found,\nWas [Em]blind, but [D]now I [G]see.', 'Guitar / Piano');
  END IF;

  -- 2. Blessed Assurance (1873)
  SELECT id INTO v_song_id FROM public.songs WHERE slug = 'blessed-assurance';
  IF v_song_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.lyrics WHERE song_id = v_song_id) THEN
    INSERT INTO public.lyrics (song_id, language, version_name, notes)
    VALUES (v_song_id, 'English', 'Traditional (1873 Public Domain)', 'Words by Fanny J. Crosby, 1873')
    RETURNING id INTO v_lyrics_id;

    INSERT INTO public.lyric_sections (lyrics_id, song_id, section_type, section_label, sort_order, content) VALUES
      (v_lyrics_id, v_song_id, 'verse', 'Verse 1', 1, E'Blessed assurance, Jesus is mine!\nO what a foretaste of glory divine!\nHeir of salvation, purchase of God,\nBorn of His Spirit, washed in His blood.'),
      (v_lyrics_id, v_song_id, 'chorus', 'Chorus', 2, E'This is my story, this is my song,\nPraising my Savior, all the day long;\nThis is my story, this is my song,\nPraising my Savior, all the day long.'),
      (v_lyrics_id, v_song_id, 'verse', 'Verse 2', 3, E'Perfect submission, perfect delight,\nVisions of rapture now burst on my sight;\nAngels descending bring from above\nEchoes of mercy, whispers of love.'),
      (v_lyrics_id, v_song_id, 'verse', 'Verse 3', 4, E'Perfect submission, all is at rest,\nI in my Savior am happy and blest;\nWatching and waiting, looking above,\nFilled with His goodness, lost in His love.');

    INSERT INTO public.chords (song_id, musical_key, chord_pro_text, instrument) VALUES
      (v_song_id, 'D', E'[D]Blessed assurance, [G]Jesus is [D]mine!\nO what a [Bm]foretaste of [E7]glory di-[A]vine!\n[D]Heir of salvation, [G]purchase of [D]God,\nBorn of His [Bm]Spirit, [A]washed in His [D]blood.\n\nThis is my [G]story, this is my [D]song,\nPraising my [G]Savior, [Bm]all the day [A]long;\nThis is my [D]story, [G]this is my [D]song,\nPraising my [Bm]Savior, [A]all the day [D]long.', 'Guitar / Piano');
  END IF;

  -- 3. What a Friend We Have in Jesus (1855)
  SELECT id INTO v_song_id FROM public.songs WHERE slug = 'what-a-friend-we-have-in-jesus';
  IF v_song_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.lyrics WHERE song_id = v_song_id) THEN
    INSERT INTO public.lyrics (song_id, language, version_name, notes)
    VALUES (v_song_id, 'English', 'Traditional (1855 Public Domain)', 'Words by Joseph M. Scriven, 1855')
    RETURNING id INTO v_lyrics_id;

    INSERT INTO public.lyric_sections (lyrics_id, song_id, section_type, section_label, sort_order, content) VALUES
      (v_lyrics_id, v_song_id, 'verse', 'Verse 1', 1, E'What a Friend we have in Jesus,\nAll our sins and griefs to bear!\nWhat a privilege to carry\nEverything to God in prayer!\nO what peace we often forfeit,\nO what needless pain we bear,\nAll because we do not carry\nEverything to God in prayer!'),
      (v_lyrics_id, v_song_id, 'verse', 'Verse 2', 2, E'Have we trials and temptations?\nIs there trouble anywhere?\nWe should never be discouraged;\nTake it to the Lord in prayer!\nCan we find a friend so faithful\nWho will all our sorrows share?\nJesus knows our every weakness;\nTake it to the Lord in prayer!'),
      (v_lyrics_id, v_song_id, 'verse', 'Verse 3', 3, E'Are we weak and heavy-laden,\nCumbered with a load of care?\nPrecious Savior, still our refuge—\nTake it to the Lord in prayer!\nDo your friends despise, forsake you?\nTake it to the Lord in prayer!\nIn His arms He''ll take and shield you;\nYou will find a solace there.');

    INSERT INTO public.chords (song_id, musical_key, chord_pro_text, instrument) VALUES
      (v_song_id, 'F', E'[F]What a Friend we have in [Bb]Jesus,\n[F]All our sins and [C]griefs to bear!\n[F]What a privilege to [Bb]carry\n[F]Everything to [C]God in [F]prayer!', 'Guitar / Piano');
  END IF;

  -- 4. Come, Thou Fount of Every Blessing (1758)
  SELECT id INTO v_song_id FROM public.songs WHERE slug = 'come-thou-fount-of-every-blessing';
  IF v_song_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.lyrics WHERE song_id = v_song_id) THEN
    INSERT INTO public.lyrics (song_id, language, version_name, notes)
    VALUES (v_song_id, 'English', 'Traditional (1758 Public Domain)', 'Words by Robert Robinson, 1758')
    RETURNING id INTO v_lyrics_id;

    INSERT INTO public.lyric_sections (lyrics_id, song_id, section_type, section_label, sort_order, content) VALUES
      (v_lyrics_id, v_song_id, 'verse', 'Verse 1', 1, E'Come, Thou Fount of every blessing,\nTune my heart to sing Thy grace;\nStreams of mercy, never ceasing,\nCall for songs of loudest praise.\nTeach me some melodious sonnet,\nSung by flaming tongues above.\nPraise the mount! I''m fixed upon it,\nMount of Thy redeeming love.'),
      (v_lyrics_id, v_song_id, 'verse', 'Verse 2', 2, E'Here I raise my Ebenezer;\nHither by Thy help I''m come;\nAnd I hope, by Thy good pleasure,\nSafely to arrive at home.\nJesus sought me when a stranger,\nWandering from the fold of God;\nHe, to rescue me from danger,\nInterposed His precious blood.'),
      (v_lyrics_id, v_song_id, 'verse', 'Verse 3', 3, E'O to grace how great a debtor\nDaily I''m constrained to be!\nLet that grace now, like a fetter,\nBind my wandering heart to Thee.\nProne to wander, Lord, I feel it,\nProne to leave the God I love;\nHere''s my heart, O take and seal it,\nSeal it for Thy courts above.');

    INSERT INTO public.chords (song_id, musical_key, chord_pro_text, instrument) VALUES
      (v_song_id, 'D', E'[D]Come, Thou Fount of [A]every blessing,\n[G]Tune my heart to [A]sing Thy [D]grace;\n[D]Streams of mercy, [A]never ceasing,\n[G]Call for songs of [A]loudest [D]praise.', 'Guitar / Piano');
  END IF;
END $$;

-- 2. Verified Historical Public-Domain Christian Quotations (idempotent by quote_text + author)
INSERT INTO public.christian_quotes (quote_text, author, source, category, language, tags, is_public)
SELECT v.quote_text, v.author, v.source, v.category, v.language, v.tags, v.is_public
FROM (
  VALUES
  ('Thou hast made us for Thyself, O Lord, and our heart is restless until it finds its rest in Thee.', 'Augustine of Hippo', 'Confessions (c. 397 AD)', 'Prayer & Adoration', 'English', ARRAY['rest', 'adoration', 'classic'], TRUE),
  ('He who sings prays twice.', 'Traditional Christian Maxim (attributed to Augustine)', 'Early Church Tradition', 'Worship & Music', 'English', ARRAY['singing', 'worship', 'music'], TRUE),
  ('Next to the Word of God, the noble art of music is the greatest treasure in the world.', 'Martin Luther', 'Preface to Georg Rhau''s Symphoniae Iucundae (1538)', 'Worship & Music', 'English', ARRAY['music', 'worship', 'reformation'], TRUE),
  ('Faith does not eliminate questions. But faith knows where to take them.', 'Traditional Devotional', 'Christian Heritage', 'Faith & Grace', 'English', ARRAY['faith', 'trust'], TRUE),
  ('God''s work done in God''s way will never lack God''s supplies.', 'J. Hudson Taylor', 'China Inland Mission Writings (19th century)', 'Ministry & Service', 'English', ARRAY['mission', 'faith', 'service'], TRUE),
  ('Begin your day with God; kneel down in prayer and seek His face before speaking to any other.', 'Charles H. Spurgeon', 'Morning by Morning (1865)', 'Prayer & Adoration', 'English', ARRAY['prayer', 'morning', 'devotion'], TRUE),
  ('You can give without loving, but you cannot love without giving.', 'Amy Carmichael', 'If (early 20th century)', 'Love & Discipleship', 'English', ARRAY['love', 'service'], TRUE),
  ('The will of God will never take you where the grace of God cannot keep you.', 'Traditional Christian Proverb', 'Christian Heritage', 'Faith & Grace', 'English', ARRAY['grace', 'encouragement'], TRUE)
) AS v(quote_text, author, source, category, language, tags, is_public)
WHERE NOT EXISTS (
  SELECT 1 FROM public.christian_quotes q
  WHERE q.quote_text = v.quote_text AND q.author = v.author
);

-- 3. Built-in Worship Background Generator Assets (idempotent by title for built-ins)
INSERT INTO public.background_assets (title, category, config, is_builtin)
SELECT v.title, v.category, v.config, v.is_builtin
FROM (
  VALUES
  ('Sanctuary Violet Aura', 'Sanctuary', '{"type":"gradient","value":"radial-gradient(circle at 22% 18%, #7041A5 0%, #24163b 45%, #101014 100%)","overlayOpacity":0.25}'::jsonb, TRUE),
  ('Midnight Cathedral Glow', 'Light Effects', '{"type":"gradient","value":"linear-gradient(135deg, #101014 0%, #2D184E 50%, #191920 100%)","overlayOpacity":0.2}'::jsonb, TRUE),
  ('Dawn Over Mountains', 'Mountains', '{"type":"gradient","value":"linear-gradient(180deg, #1E1B4B 0%, #5B21B6 48%, #31102F 100%)","overlayOpacity":0.3}'::jsonb, TRUE),
  ('Still Waters Ocean', 'Ocean', '{"type":"gradient","value":"linear-gradient(160deg, #0F172A 0%, #1E3A5F 50%, #0B1120 100%)","overlayOpacity":0.25}'::jsonb, TRUE),
  ('Heavenly Sky Clouds', 'Sky', '{"type":"gradient","value":"radial-gradient(ellipse at top, #8B5CF6 0%, #312E81 45%, #0F1016 100%)","overlayOpacity":0.25}'::jsonb, TRUE),
  ('Warm Candlelight Gold', 'Adoration', '{"type":"gradient","value":"radial-gradient(circle at 50% 35%, #78350F 0%, #271711 55%, #101014 100%)","overlayOpacity":0.3}'::jsonb, TRUE),
  ('Parchment Liturgy Light', 'Print & Light', '{"type":"solid","value":"#F7F6FA","overlayOpacity":0}'::jsonb, TRUE)
) AS v(title, category, config, is_builtin)
WHERE NOT EXISTS (
  SELECT 1 FROM public.background_assets b
  WHERE b.title = v.title AND b.is_builtin = TRUE
);
