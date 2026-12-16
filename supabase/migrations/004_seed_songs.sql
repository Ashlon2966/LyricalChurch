-- LyricalChurch Initial Song Catalogue Seed (50 English Christian Worship Songs)
-- Strictly respects copyright: contemporary worship songs are seeded with metadata ONLY.
-- Verified 19th-century public-domain hymns include public-domain lyrics for immediate testing.

INSERT INTO public.song_categories (slug, name, description, sort_order) VALUES
  ('contemporary-worship', 'Contemporary Worship', 'Modern congregational praise and worship songs', 1),
  ('praise-celebration', 'Praise & Celebration', 'Upbeat joyful praise songs for gatherings and youth events', 2),
  ('adoration-reflection', 'Adoration & Reflection', 'Reverent, contemplative songs for prayer and Eucharistic adoration', 3),
  ('gospel-anthem', 'Gospel Anthem', 'Soulful gospel-rooted declarations of faith', 4),
  ('traditional-hymn', 'Traditional Hymn', 'Classic timeless hymns of the Christian church', 5),
  ('modern-hymn', 'Modern Hymn', 'Theologically rich contemporary hymns', 6),
  ('liturgical-mass', 'Liturgical & Mass', 'Songs suited for Holy Mass and liturgical celebrations', 7)
ON CONFLICT (slug) DO NOTHING;

INSERT INTO public.songs (
  title, slug, artist_name, worship_band, original_key, tempo_bpm, time_signature,
  language, category_name, mood_tags, occasion_tags, bible_references, description,
  credits, copyright_info, license_type, is_public_domain, has_lyrics, has_chords,
  has_presentation, is_featured, is_public, popularity_score
) VALUES
  ('What a Beautiful Name', 'what-a-beautiful-name', 'Hillsong Worship', 'Hillsong Worship', 'D', 68, '4/4', 'English', 'Contemporary Worship', ARRAY['reverent','majestic'], ARRAY['Sunday Worship','Adoration','Easter'], 'Philippians 2:9-11; Hebrews 1:4', 'A declaration of the beauty, wonder, and power of the name of Jesus.', 'Ben Fielding, Brooke Ligertwood', 'Copyrighted — add licensed church lyrics via CCLI', 'CCLI Licensed', FALSE, FALSE, TRUE, FALSE, TRUE, TRUE, 99),
  ('Oceans (Where Feet May Fail)', 'oceans-where-feet-may-fail', 'Hillsong UNITED', 'Hillsong UNITED', 'D', 66, '4/4', 'English', 'Adoration & Reflection', ARRAY['reflective','trusting'], ARRAY['Adoration','Prayer Meeting','Retreat'], 'Matthew 14:22-33', 'A prayer of trust when stepping out in faith beyond what is comfortable.', 'Matt Crocker, Joel Houston, Salomon Ligthelm', 'Copyrighted — add licensed church lyrics via CCLI', 'CCLI Licensed', FALSE, FALSE, TRUE, FALSE, TRUE, TRUE, 98),
  ('Cornerstone', 'cornerstone', 'Hillsong Worship', 'Hillsong Worship', 'C', 71, '4/4', 'English', 'Modern Hymn', ARRAY['steadfast','hopeful'], ARRAY['Sunday Worship','Holy Mass','Funeral'], 'Ephesians 2:20; 1 Peter 2:6', 'Built upon the classic hymn My Hope Is Built on Nothing Less, anchoring faith in Christ.', 'Edward Mote, Eric Liljero, Jonas Myrin, Reuben Morgan', 'Copyrighted — add licensed church lyrics via CCLI', 'CCLI Licensed', FALSE, FALSE, TRUE, FALSE, FALSE, TRUE, 94),
  ('Mighty to Save', 'mighty-to-save', 'Hillsong Worship', 'Hillsong Worship', 'A', 74, '4/4', 'English', 'Contemporary Worship', ARRAY['victorious','hopeful'], ARRAY['Sunday Worship','Praise and Worship','Youth Gathering'], 'Zephaniah 3:17', 'An anthem proclaiming God''s compassion and power to save.', 'Ben Fielding, Reuben Morgan', 'Copyrighted — add licensed church lyrics via CCLI', 'CCLI Licensed', FALSE, FALSE, TRUE, FALSE, FALSE, TRUE, 90),
  ('Who You Say I Am', 'who-you-say-i-am', 'Hillsong Worship', 'Hillsong Worship', 'G', 86, '6/8', 'English', 'Contemporary Worship', ARRAY['joyful','identity'], ARRAY['Sunday Worship','Youth Retreat','Youth Gathering'], 'John 8:36; 1 John 3:1', 'Celebrating our identity as children of God set free in Christ.', 'Ben Fielding, Reuben Morgan', 'Copyrighted — add licensed church lyrics via CCLI', 'CCLI Licensed', FALSE, FALSE, TRUE, FALSE, FALSE, TRUE, 92),
  ('King of Kings', 'king-of-kings', 'Hillsong Worship', 'Hillsong Worship', 'D', 68, '4/4', 'English', 'Modern Hymn', ARRAY['triumphant','narrative'], ARRAY['Easter','Good Friday','Sunday Worship','Christmas'], '1 Timothy 6:15; Luke 2', 'Recounts the Gospel narrative from creation and incarnation to resurrection.', 'Brooke Ligertwood, Scott Ligertwood, Jason Ingram', 'Copyrighted — add licensed church lyrics via CCLI', 'CCLI Licensed', FALSE, FALSE, TRUE, FALSE, TRUE, TRUE, 96),
  ('Goodness of God', 'goodness-of-god', 'Bethel Music', 'Bethel Music / Jenn Johnson', 'Ab', 63, '4/4', 'English', 'Contemporary Worship', ARRAY['grateful','warm'], ARRAY['Sunday Worship','Adoration','Wedding','Evening Worship'], 'Psalm 23:6; Psalm 107:1', 'A testimony of God''s faithfulness throughout every season of life.', 'Jenn Johnson, Ed Cash, Jason Ingram, Ben Fielding, Brian Johnson', 'Copyrighted — add licensed church lyrics via CCLI', 'CCLI Licensed', FALSE, FALSE, TRUE, FALSE, TRUE, TRUE, 99),
  ('No Longer Slaves', 'no-longer-slaves', 'Bethel Music', 'Bethel Music / Jonathan & Melissa Helser', 'Bb', 74, '4/4', 'English', 'Contemporary Worship', ARRAY['freedom','courageous'], ARRAY['Praise and Worship','Retreat','Youth Retreat','Healing Service'], 'Romans 8:15; Exodus 14', 'Proclaiming freedom from fear as beloved sons and daughters of God.', 'Jonathan David Helser, Melissa Helser, Brian Johnson, Joel Case', 'Copyrighted — add licensed church lyrics via CCLI', 'CCLI Licensed', FALSE, FALSE, TRUE, FALSE, FALSE, TRUE, 93),
  ('The Blessing', 'the-blessing', 'Kari Jobe / Cody Carnes', 'Elevation Worship', 'B', 70, '4/4', 'English', 'Adoration & Reflection', ARRAY['peaceful','blessing'], ARRAY['Sunday Worship','Wedding','Healing Service','Night Prayer'], 'Numbers 6:24-26', 'Musical setting of the Aaronic blessing over families and generations.', 'Chris Brown, Cody Carnes, Kari Jobe, Steven Furtick', 'Copyrighted — add licensed church lyrics via CCLI', 'CCLI Licensed', FALSE, FALSE, TRUE, FALSE, TRUE, TRUE, 97),
  ('Way Maker', 'way-maker', 'Sinach', 'Sinach', 'E', 68, '4/4', 'English', 'Gospel Anthem', ARRAY['faithful','miracle'], ARRAY['Sunday Worship','Healing Service','Prayer Meeting','Adoration'], 'Isaiah 43:16; John 14:6', 'Declaring God as miracle worker, promise keeper, and light in the darkness.', 'Osinachi Kalu Okoro Egbu (Sinach)', 'Copyrighted — add licensed church lyrics via CCLI', 'CCLI Licensed', FALSE, FALSE, TRUE, FALSE, TRUE, TRUE, 98),
  ('10,000 Reasons (Bless the Lord)', '10000-reasons', 'Matt Redman', 'Matt Redman', 'G', 73, '4/4', 'English', 'Contemporary Worship', ARRAY['grateful','peaceful'], ARRAY['Sunday Worship','Holy Mass','Evening Worship'], 'Psalm 103:1-5', 'Calling on the soul to bless the Lord through every morning and evening.', 'Jonas Myrin, Matt Redman', 'Copyrighted — add licensed church lyrics via CCLI', 'CCLI Licensed', FALSE, FALSE, TRUE, FALSE, TRUE, TRUE, 97),
  ('Blessed Be Your Name', 'blessed-be-your-name', 'Matt Redman', 'Matt Redman', 'B', 116, '4/4', 'English', 'Praise & Celebration', ARRAY['steadfast','upbeat'], ARRAY['Praise and Worship','Youth Gathering','Outdoor Worship'], 'Job 1:21', 'Praising God in times of abundance as well as in seasons of trial.', 'Beth Redman, Matt Redman', 'Copyrighted — add licensed church lyrics via CCLI', 'CCLI Licensed', FALSE, FALSE, TRUE, FALSE, FALSE, TRUE, 89),
  ('Here I Am to Worship', 'here-i-am-to-worship', 'Tim Hughes', 'Tim Hughes', 'E', 72, '4/4', 'English', 'Adoration & Reflection', ARRAY['humble','adoration'], ARRAY['Adoration','Eucharistic Celebration','Christmas','Prayer Meeting'], 'John 8:12; Philippians 2:6-11', 'Simple, timeless invitation to bow down before the Light of the World.', 'Tim Hughes', 'Copyrighted — add licensed church lyrics via CCLI', 'CCLI Licensed', FALSE, FALSE, TRUE, FALSE, FALSE, TRUE, 91),
  ('How Great Is Our God', 'how-great-is-our-god', 'Chris Tomlin', 'Chris Tomlin', 'C', 78, '4/4', 'English', 'Contemporary Worship', ARRAY['majestic','awe'], ARRAY['Sunday Worship','Praise and Worship','Outdoor Worship'], 'Psalm 104:1-2; Revelation 5', 'Exalting the splendor and eternal majesty of the Triune God.', 'Chris Tomlin, Ed Cash, Jesse Reeves', 'Copyrighted — add licensed church lyrics via CCLI', 'CCLI Licensed', FALSE, FALSE, TRUE, FALSE, FALSE, TRUE, 95),
  ('Good Good Father', 'good-good-father', 'Chris Tomlin', 'Chris Tomlin', 'A', 48, '6/8', 'English', 'Adoration & Reflection', ARRAY['tender','intimate'], ARRAY['Adoration','Chill Worship','Prayer Meeting'], 'Matthew 7:11; Psalm 68:5', 'Reflecting on the loving fatherhood of God.', 'Anthony Brown, Pat Barrett', 'Copyrighted — add licensed church lyrics via CCLI', 'CCLI Licensed', FALSE, FALSE, TRUE, FALSE, FALSE, TRUE, 91),
  ('Amazing Grace (My Chains Are Gone)', 'amazing-grace-my-chains-are-gone', 'Chris Tomlin', 'Chris Tomlin', 'F', 68, '4/4', 'English', 'Modern Hymn', ARRAY['grace','redemption'], ARRAY['Sunday Worship','Easter','Good Friday','Funeral'], 'Ephesians 2:8-9', 'Traditional hymn paired with a modern chorus of freedom and mercy.', 'John Newton, Chris Tomlin, Louie Giglio', 'Copyrighted — add licensed church lyrics via CCLI', 'CCLI Licensed', FALSE, FALSE, TRUE, FALSE, FALSE, TRUE, 90),
  ('Our God', 'our-god', 'Chris Tomlin', 'Chris Tomlin', 'B', 105, '4/4', 'English', 'Praise & Celebration', ARRAY['bold','energetic'], ARRAY['Youth Retreat','Youth Gathering','Praise and Worship'], 'Romans 8:31', 'Bold proclamation that our God is greater and stronger than anything we face.', 'Chris Tomlin, Jesse Reeves, Jonas Myrin, Matt Redman', 'Copyrighted — add licensed church lyrics via CCLI', 'CCLI Licensed', FALSE, FALSE, TRUE, FALSE, FALSE, TRUE, 88),
  ('In Christ Alone', 'in-christ-alone', 'Keith Getty / Stuart Townend', 'Getty Music', 'Eb', 68, '3/4', 'English', 'Modern Hymn', ARRAY['theological','reverent'], ARRAY['Sunday Worship','Easter','Good Friday','Holy Mass'], 'Acts 4:12; 1 Corinthians 15', 'A sweeping modern hymn tracing Christ''s life, cross, resurrection, and return.', 'Keith Getty, Stuart Townend', 'Copyrighted — add licensed church lyrics via CCLI', 'CCLI Licensed', FALSE, FALSE, TRUE, FALSE, TRUE, TRUE, 94),
  ('How Deep the Father''s Love for Us', 'how-deep-the-fathers-love-for-us', 'Stuart Townend', 'Stuart Townend', 'F', 64, '4/4', 'English', 'Modern Hymn', ARRAY['contemplative','sacrificial'], ARRAY['Good Friday','Passion Service','Adoration','Eucharistic Celebration'], '1 John 3:1; Romans 5:8', 'Meditating on the Father''s immeasurable love displayed at Calvary.', 'Stuart Townend', 'Copyrighted — add licensed church lyrics via CCLI', 'CCLI Licensed', FALSE, FALSE, TRUE, FALSE, FALSE, TRUE, 89),
  ('Build My Life', 'build-my-life', 'Pat Barrett', 'Housefires / Pat Barrett', 'G', 72, '4/4', 'English', 'Contemporary Worship', ARRAY['devoted','surrender'], ARRAY['Sunday Worship','Adoration','Retreat','Evening Worship'], 'Matthew 7:24; Psalm 27:4', 'Rooting one''s whole life upon the unshakeable love of Jesus.', 'Brett Younker, Karl Martin, Kirby Kaple, Matt Redman, Pat Barrett', 'Copyrighted — add licensed church lyrics via CCLI', 'CCLI Licensed', FALSE, FALSE, TRUE, FALSE, TRUE, TRUE, 95),
  ('Living Hope', 'living-hope', 'Phil Wickham', 'Phil Wickham', 'Eb', 72, '4/4', 'English', 'Contemporary Worship', ARRAY['resurrection','joyful'], ARRAY['Easter','Sunday Worship','Praise and Worship'], '1 Peter 1:3', 'Celebrating the cross and empty tomb that brought a living hope.', 'Brian Johnson, Phil Wickham', 'Copyrighted — add licensed church lyrics via CCLI', 'CCLI Licensed', FALSE, FALSE, TRUE, FALSE, TRUE, TRUE, 95),
  ('This Is Amazing Grace', 'this-is-amazing-grace', 'Phil Wickham', 'Phil Wickham', 'Bb', 98, '4/4', 'English', 'Praise & Celebration', ARRAY['joyful','energetic'], ARRAY['Praise and Worship','Youth Gathering','Easter'], 'Ephesians 1:7; Revelation 5:12', 'High-energy song of praise to the King of Glory.', 'Jeremy Riddle, Josh Farro, Phil Wickham', 'Copyrighted — add licensed church lyrics via CCLI', 'CCLI Licensed', FALSE, FALSE, TRUE, FALSE, FALSE, TRUE, 91),
  ('Battle Belongs', 'battle-belongs', 'Phil Wickham', 'Phil Wickham', 'Db', 81, '4/4', 'English', 'Contemporary Worship', ARRAY['courageous','victorious'], ARRAY['Prayer Meeting','Youth Retreat','Praise and Worship'], '2 Chronicles 20:15', 'Facing trials with worship knowing the battle belongs to the Lord.', 'Brian Johnson, Phil Wickham', 'Copyrighted — add licensed church lyrics via CCLI', 'CCLI Licensed', FALSE, FALSE, TRUE, FALSE, FALSE, TRUE, 92),
  ('Gratitude', 'gratitude', 'Brandon Lake', 'Brandon Lake', 'B', 78, '6/8', 'English', 'Adoration & Reflection', ARRAY['passionate','thankful'], ARRAY['Sunday Worship','Adoration','Evening Worship'], 'Psalm 100:4; 1 Thessalonians 5:18', 'Offering a simple hallelujah as an act of heartfelt gratitude.', 'Brandon Lake, Benjamin Hastings, Dante Bowe', 'Copyrighted — add licensed church lyrics via CCLI', 'CCLI Licensed', FALSE, FALSE, TRUE, FALSE, TRUE, TRUE, 96),
  ('I Speak Jesus', 'i-speak-jesus', 'Charity Gayle', 'Charity Gayle', 'E', 74, '4/4', 'English', 'Gospel Anthem', ARRAY['healing','prayerful'], ARRAY['Healing Service','Prayer Meeting','Adoration'], 'Acts 4:12; Philippians 2:9', 'Speaking the name of Jesus over families, fear, and brokenness.', 'Abby Benton, Carlene Prince, Dustin Smith, Jesse Reeves, Kristen Dutton, Raina Pratt', 'Copyrighted — add licensed church lyrics via CCLI', 'CCLI Licensed', FALSE, FALSE, TRUE, FALSE, FALSE, TRUE, 94),
  ('Firm Foundation (He Won''t)', 'firm-foundation-he-wont', 'Cody Carnes', 'Cody Carnes / Maverick City', 'Bb', 75, '6/8', 'English', 'Gospel Anthem', ARRAY['steadfast','hopeful'], ARRAY['Sunday Worship','Prayer Meeting','Retreat'], 'Matthew 7:24-25', 'Confidence that Christ remains an unfailing foundation through every storm.', 'Austin Davis, Chandler Moore, Cody Carnes', 'Copyrighted — add licensed church lyrics via CCLI', 'CCLI Licensed', FALSE, FALSE, TRUE, FALSE, FALSE, TRUE, 93),
  ('Christ Be Magnified', 'christ-be-magnified', 'Cody Carnes', 'Cody Carnes', 'A', 72, '4/4', 'English', 'Contemporary Worship', ARRAY['exalting','devoted'], ARRAY['Sunday Worship','Adoration','Retreat'], 'Philippians 1:20', 'A prayer that Christ be magnified in every circumstance.', 'Cody Carnes, Cory Asbury, Ethan Hulse', 'Copyrighted — add licensed church lyrics via CCLI', 'CCLI Licensed', FALSE, FALSE, TRUE, FALSE, FALSE, TRUE, 87),
  ('Raise a Hallelujah', 'raise-a-hallelujah', 'Bethel Music', 'Bethel Music / Jonathan & Melissa Helser', 'Db', 82, '4/4', 'English', 'Praise & Celebration', ARRAY['bold','triumphant'], ARRAY['Praise and Worship','Youth Retreat','Youth Gathering'], 'Psalm 23:5; 2 Chronicles 20:22', 'Singing praise as an act of faith in the presence of adversity.', 'Jake Stevens, Jonathan David Helser, Melissa Helser, Molly Skaggs', 'Copyrighted — add licensed church lyrics via CCLI', 'CCLI Licensed', FALSE, FALSE, TRUE, FALSE, FALSE, TRUE, 91),
  ('Reckless Love', 'reckless-love', 'Cory Asbury', 'Cory Asbury', 'Gb', 56, '6/8', 'English', 'Contemporary Worship', ARRAY['compassionate','emotive'], ARRAY['Retreat','Youth Retreat','Adoration'], 'Luke 15:4-7', 'Marveling at the pursuing love of God for the lost.', 'Caleb Culver, Cory Asbury, Ran Jackson', 'Copyrighted — add licensed church lyrics via CCLI', 'CCLI Licensed', FALSE, FALSE, TRUE, FALSE, FALSE, TRUE, 90),
  ('King of My Heart', 'king-of-my-heart', 'Bethel Music', 'Bethel Music / John Mark & Sarah McMillan', 'A', 68, '4/4', 'English', 'Adoration & Reflection', ARRAY['intimate','chill'], ARRAY['Chill Worship','Adoration','Evening Worship','Night Prayer'], 'Psalm 73:26', 'Affirming that God is good and faithful as King of our hearts.', 'John Mark McMillan, Sarah McMillan', 'Copyrighted — add licensed church lyrics via CCLI', 'CCLI Licensed', FALSE, FALSE, TRUE, FALSE, FALSE, TRUE, 89),
  ('Holy Spirit', 'holy-spirit-torwalt', 'Bryan and Katie Torwalt', 'Jesus Culture', 'D', 72, '4/4', 'English', 'Adoration & Reflection', ARRAY['welcoming','peaceful'], ARRAY['Adoration','Prayer Meeting','Retreat','Night Prayer'], 'John 14:26; Acts 2', 'Welcoming the presence of the Holy Spirit in worship.', 'Bryan Torwalt, Katie Torwalt', 'Copyrighted — add licensed church lyrics via CCLI', 'CCLI Licensed', FALSE, FALSE, TRUE, FALSE, FALSE, TRUE, 90),
  ('Great Are You Lord', 'great-are-you-lord', 'All Sons & Daughters', 'All Sons & Daughters', 'G', 48, '6/8', 'English', 'Adoration & Reflection', ARRAY['breath','reverent'], ARRAY['Adoration','Eucharistic Celebration','Chill Worship'], 'Psalm 145:3; Genesis 2:7', 'Giving back to God the very breath He placed within us.', 'David Leonard, Jason Ingram, Leslie Jordan', 'Copyrighted — add licensed church lyrics via CCLI', 'CCLI Licensed', FALSE, FALSE, TRUE, FALSE, FALSE, TRUE, 92),
  ('Forever', 'forever-kari-jobe', 'Kari Jobe', 'Kari Jobe', 'G', 72, '4/4', 'English', 'Contemporary Worship', ARRAY['resurrection','majestic'], ARRAY['Easter','Good Friday','Sunday Worship'], '1 Corinthians 15:55; Revelation 5', 'Celebrating the victory of Christ from the cross to the empty grave.', 'Brian Johnson, Christa Black Gifford, Gabriel Wilson, Jenn Johnson, Joel Taylor, Kari Jobe', 'Copyrighted — add licensed church lyrics via CCLI', 'CCLI Licensed', FALSE, FALSE, TRUE, FALSE, FALSE, TRUE, 88),
  ('The Stand', 'the-stand', 'Hillsong UNITED', 'Hillsong UNITED', 'A', 72, '4/4', 'English', 'Contemporary Worship', ARRAY['surrender','crescendo'], ARRAY['Youth Retreat','Retreat','Evening Worship'], 'Ephesians 6:13; Romans 12:1', 'Surrendering heart and soul in response to Christ''s sacrifice.', 'Joel Houston', 'Copyrighted — add licensed church lyrics via CCLI', 'CCLI Licensed', FALSE, FALSE, TRUE, FALSE, FALSE, TRUE, 87),
  ('From the Inside Out', 'from-the-inside-out', 'Hillsong UNITED', 'Hillsong UNITED', 'C', 67, '6/8', 'English', 'Adoration & Reflection', ARRAY['humble','surrender'], ARRAY['Retreat','Prayer Meeting','Adoration'], 'Psalm 51:10', 'A prayer for renewal and devotion from the inside out.', 'Joel Houston', 'Copyrighted — add licensed church lyrics via CCLI', 'CCLI Licensed', FALSE, FALSE, TRUE, FALSE, FALSE, TRUE, 85),
  ('Hosanna', 'hosanna-hillsong', 'Hillsong UNITED', 'Hillsong UNITED', 'E', 76, '4/4', 'English', 'Contemporary Worship', ARRAY['passionate','expectant'], ARRAY['Sunday Worship','Passion Service','Youth Gathering'], 'Matthew 21:9; Psalm 51:10', 'Crying out Hosanna for renewal in the church and world.', 'Brooke Ligertwood', 'Copyrighted — add licensed church lyrics via CCLI', 'CCLI Licensed', FALSE, FALSE, TRUE, FALSE, FALSE, TRUE, 89),
  ('Touch of Heaven', 'touch-of-heaven', 'Hillsong Worship', 'Hillsong Worship', 'F', 68, '4/4', 'English', 'Adoration & Reflection', ARRAY['intimate','chill'], ARRAY['Chill Worship','Adoration','Night Prayer'], 'Psalm 63:1-3', 'Longing for the presence of God above everything else.', 'Aodhan King, Hannah Hobbs, Michael Fatkin', 'Copyrighted — add licensed church lyrics via CCLI', 'CCLI Licensed', FALSE, FALSE, TRUE, FALSE, FALSE, TRUE, 84),
  ('Yet Not I But Through Christ in Me', 'yet-not-i-but-through-christ-in-me', 'CityAlight', 'CityAlight', 'C', 74, '4/4', 'English', 'Modern Hymn', ARRAY['hopeful','christ-centered'], ARRAY['Sunday Worship','Holy Mass','Funeral'], 'Galatians 2:20', 'A deeply encouraging modern hymn centered on Christ''s indwelling grace.', 'Jonny Robinson, Michael Farren, Rich Thompson', 'Copyrighted — add licensed church lyrics via CCLI', 'CCLI Licensed', FALSE, FALSE, TRUE, FALSE, TRUE, TRUE, 93),
  ('Only a Holy God', 'only-a-holy-god', 'CityAlight', 'CityAlight', 'D', 62, '6/8', 'English', 'Modern Hymn', ARRAY['holy','reverent'], ARRAY['Adoration','Sunday Worship','Holy Mass'], 'Isaiah 6:3; Revelation 15:4', 'Meditating on the unmatched holiness and mercy of God.', 'Dustin Smith, Jonny Robinson, Michael Farren, Rich Thompson', 'Copyrighted — add licensed church lyrics via CCLI', 'CCLI Licensed', FALSE, FALSE, TRUE, FALSE, FALSE, TRUE, 88),
  ('Ancient of Days', 'ancient-of-days-cityalight', 'CityAlight', 'CityAlight', 'C', 78, '3/4', 'English', 'Modern Hymn', ARRAY['steadfast','majestic'], ARRAY['Sunday Worship','Holy Mass','Adoration'], 'Daniel 7:9; Psalm 90:2', 'Rejoicing that the Ancient of Days remains sovereign over all nations.', 'Jesse Reeves, Jonny Robinson, Michael Farren, Rich Thompson', 'Copyrighted — add licensed church lyrics via CCLI', 'CCLI Licensed', FALSE, FALSE, TRUE, FALSE, FALSE, TRUE, 86),
  ('Is He Worthy?', 'is-he-worthy', 'Chris Tomlin', 'Andrew Peterson / Chris Tomlin', 'A', 70, '6/8', 'English', 'Liturgical & Mass', ARRAY['call-and-response','reverent'], ARRAY['Good Friday','Easter','Eucharistic Celebration','Holy Mass'], 'Revelation 5:1-14', 'Call-and-response liturgical worship declaring the Lamb worthy.', 'Andrew Peterson, Ben Shive', 'Copyrighted — add licensed church lyrics via CCLI', 'CCLI Licensed', FALSE, FALSE, TRUE, FALSE, FALSE, TRUE, 87),
  ('At the Cross (Love Ran Red)', 'at-the-cross-love-ran-red', 'Chris Tomlin', 'Chris Tomlin', 'A', 73, '4/4', 'English', 'Contemporary Worship', ARRAY['cross','merciful'], ARRAY['Good Friday','Passion Service','Sunday Worship'], 'Romans 5:8; John 19:30', 'Remembering the mercy poured out at Calvary.', 'Chris Tomlin, Ed Cash, Jonas Myrin, Matt Armstrong, Matt Redman', 'Copyrighted — add licensed church lyrics via CCLI', 'CCLI Licensed', FALSE, FALSE, TRUE, FALSE, FALSE, TRUE, 86),
  ('Jesus Paid It All', 'jesus-paid-it-all-stanfill', 'Kristian Stanfill', 'Passion', 'B', 68, '4/4', 'English', 'Modern Hymn', ARRAY['redemption','cross'], ARRAY['Good Friday','Easter','Passion Service'], 'Isaiah 1:18; Colossians 2:14', 'Modern arrangement of Elvina Hall''s classic hymn of redemption.', 'Alex Nifong, Elvina M. Hall, John Thomas Grape', 'Copyrighted arrangement — add licensed lyrics via CCLI', 'CCLI Licensed', FALSE, FALSE, TRUE, FALSE, FALSE, TRUE, 88),
  ('I Will Follow', 'i-will-follow', 'Chris Tomlin', 'Chris Tomlin', 'C', 110, '4/4', 'English', 'Praise & Celebration', ARRAY['upbeat','discipleship'], ARRAY['Youth Gathering','Praise and Worship','Outdoor Worship'], 'Luke 9:23', 'Upbeat commitment to follow Jesus wherever He leads.', 'Chris Tomlin, Jason Ingram, Reuben Morgan', 'Copyrighted — add licensed church lyrics via CCLI', 'CCLI Licensed', FALSE, FALSE, TRUE, FALSE, FALSE, TRUE, 82),
  ('Be Thou My Vision', 'be-thou-my-vision', 'Traditional Hymn', 'Traditional Irish Hymn', 'Eb', 72, '3/4', 'English', 'Traditional Hymn', ARRAY['ancient','devotional'], ARRAY['Holy Mass','Adoration','Wedding','Night Prayer'], 'Psalm 27:1; Colossians 3:1-2', 'Ancient Irish prayer asking Christ to be our wisdom, shield, and treasure.', 'Ancient Irish (c. 8th century); trans. Mary E. Byrne; versified Eleanor Hull', 'Public Domain', 'Public Domain', TRUE, FALSE, TRUE, FALSE, TRUE, TRUE, 91),
  ('How Great Thou Art', 'how-great-thou-art', 'Traditional Hymn', 'Traditional Hymn', 'Bb', 70, '4/4', 'English', 'Traditional Hymn', ARRAY['majestic','creation'], ARRAY['Sunday Worship','Funeral','Outdoor Worship'], 'Psalm 8; Psalm 19:1', 'Classic hymn of awe at God''s creation, redemption, and promised return.', 'Carl Boberg (1885); English trans. Stuart K. Hine', 'Copyrighted English translation — add licensed lyrics via CCLI', 'CCLI Licensed', FALSE, FALSE, TRUE, FALSE, TRUE, TRUE, 93),
  ('Holy, Holy, Holy (Lord God Almighty)', 'holy-holy-holy', 'Traditional Hymn', 'Traditional Hymn', 'D', 82, '4/4', 'English', 'Traditional Hymn', ARRAY['trinitarian','solemn'], ARRAY['Holy Mass','Sunday Worship','Adoration','Eucharistic Celebration'], 'Revelation 4:8; Isaiah 6:3', 'Reginald Heber''s 1826 Trinitarian morning hymn of adoration.', 'Reginald Heber (1826), John B. Dykes (1861)', 'Public Domain (1826)', 'Public Domain', TRUE, TRUE, TRUE, TRUE, TRUE, TRUE, 94),
  ('Great Is Thy Faithfulness', 'great-is-thy-faithfulness', 'Traditional Hymn', 'Traditional Hymn', 'D', 72, '3/4', 'English', 'Traditional Hymn', ARRAY['faithful','comforting'], ARRAY['Sunday Worship','Wedding','Funeral','Evening Worship'], 'Lamentations 3:22-23', 'Hymn celebrating God''s unchanging mercy morning by morning.', 'Thomas O. Chisholm, William M. Runyan', 'Check local copyright status before reproducing lyrics', 'CCLI / Local PD Check', FALSE, FALSE, TRUE, FALSE, FALSE, TRUE, 90),
  ('It Is Well with My Soul', 'it-is-well-with-my-soul', 'Traditional Hymn', 'Traditional Hymn', 'C', 74, '4/4', 'English', 'Traditional Hymn', ARRAY['peaceful','steadfast'], ARRAY['Funeral','Healing Service','Sunday Worship','Night Prayer'], 'Psalm 46:1-3; Philippians 4:7', 'Horatio Spafford''s 1873 hymn of deep peace in Christ through grief and trial.', 'Horatio G. Spafford (1873), Philip P. Bliss (1876)', 'Public Domain (1873)', 'Public Domain', TRUE, TRUE, TRUE, TRUE, TRUE, TRUE, 92),
  ('Nothing But the Blood', 'nothing-but-the-blood', 'Traditional Hymn', 'Traditional Hymn', 'G', 92, '4/4', 'English', 'Traditional Hymn', ARRAY['atonement','joyful'], ARRAY['Good Friday','Passion Service','Sunday Worship'], 'Hebrews 9:22; 1 John 1:7', 'Robert Lowry''s 1876 hymn proclaiming cleansing and pardon in Christ''s blood.', 'Robert Lowry (1876)', 'Public Domain (1876)', 'Public Domain', TRUE, TRUE, TRUE, TRUE, FALSE, TRUE, 86)
ON CONFLICT (slug) DO NOTHING;

-- Seed verified Public Domain lyrics for the 3 19th-century Public Domain hymns
DO $$
DECLARE
  v_song_id UUID;
  v_lyrics_id UUID;
BEGIN
  -- 1. Holy, Holy, Holy (1826)
  SELECT id INTO v_song_id FROM public.songs WHERE slug = 'holy-holy-holy';
  IF v_song_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.lyrics WHERE song_id = v_song_id) THEN
    INSERT INTO public.lyrics (song_id, language, version_name, notes)
    VALUES (v_song_id, 'English', 'Traditional (1826 Public Domain)', 'Words by Reginald Heber, 1826')
    RETURNING id INTO v_lyrics_id;

    INSERT INTO public.lyric_sections (lyrics_id, song_id, section_type, section_label, sort_order, content) VALUES
      (v_lyrics_id, v_song_id, 'verse', 'Verse 1', 1, E'Holy, holy, holy! Lord God Almighty!\nEarly in the morning our song shall rise to Thee;\nHoly, holy, holy! merciful and mighty!\nGod in three Persons, blessed Trinity!'),
      (v_lyrics_id, v_song_id, 'verse', 'Verse 2', 2, E'Holy, holy, holy! all the saints adore Thee,\nCasting down their golden crowns around the glassy sea;\nCherubim and seraphim falling down before Thee,\nWho wert, and art, and evermore shalt be.'),
      (v_lyrics_id, v_song_id, 'verse', 'Verse 3', 3, E'Holy, holy, holy! though the darkness hide Thee,\nThough the eye of sinful man Thy glory may not see;\nOnly Thou art holy; there is none beside Thee,\nPerfect in power, in love, and purity.'),
      (v_lyrics_id, v_song_id, 'verse', 'Verse 4', 4, E'Holy, holy, holy! Lord God Almighty!\nAll Thy works shall praise Thy name, in earth, and sky, and sea;\nHoly, holy, holy! merciful and mighty!\nGod in three Persons, blessed Trinity!');

    INSERT INTO public.chords (song_id, musical_key, chord_pro_text, instrument) VALUES
      (v_song_id, 'D', E'[D]Holy, [Bm]holy, [A]ho-[D]ly! [G]Lord God Al-[D]mighty!\n[A]Early in the [D]morn-[Bm]ing our [E7]song shall rise to [A]Thee;\n[D]Holy, [Bm]holy, [A]ho-[D]ly! [G]merciful and [D]mighty!\n[Bm]God in three [G]Per-[D]sons, [A]blessed Trini-[D]ty!', 'Guitar / Piano');
  END IF;

  -- 2. It Is Well with My Soul (1873)
  SELECT id INTO v_song_id FROM public.songs WHERE slug = 'it-is-well-with-my-soul';
  IF v_song_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.lyrics WHERE song_id = v_song_id) THEN
    INSERT INTO public.lyrics (song_id, language, version_name, notes)
    VALUES (v_song_id, 'English', 'Traditional (1873 Public Domain)', 'Words by Horatio G. Spafford, 1873')
    RETURNING id INTO v_lyrics_id;

    INSERT INTO public.lyric_sections (lyrics_id, song_id, section_type, section_label, sort_order, content) VALUES
      (v_lyrics_id, v_song_id, 'verse', 'Verse 1', 1, E'When peace, like a river, attendeth my way,\nWhen sorrows like sea billows roll;\nWhatever my lot, Thou hast taught me to say,\nIt is well, it is well with my soul.'),
      (v_lyrics_id, v_song_id, 'chorus', 'Chorus', 2, E'It is well with my soul,\nIt is well, it is well with my soul.'),
      (v_lyrics_id, v_song_id, 'verse', 'Verse 2', 3, E'Though Satan should buffet, though trials should come,\nLet this blest assurance control,\nThat Christ hath regarded my helpless estate,\nAnd hath shed His own blood for my soul.'),
      (v_lyrics_id, v_song_id, 'verse', 'Verse 3', 4, E'My sin—oh, the bliss of this glorious thought!—\nMy sin, not in part but the whole,\nIs nailed to the cross, and I bear it no more,\nPraise the Lord, praise the Lord, O my soul!'),
      (v_lyrics_id, v_song_id, 'verse', 'Verse 4', 5, E'And Lord, haste the day when my faith shall be sight,\nThe clouds be rolled back as a scroll;\nThe trump shall resound, and the Lord shall descend,\nEven so, it is well with my soul.');

    INSERT INTO public.chords (song_id, musical_key, chord_pro_text, instrument) VALUES
      (v_song_id, 'C', E'When [C]peace, like a river, at-[F]tendeth my [C]way,\nWhen [Am]sorrows like [D7]sea billows [G]roll;\nWhat-[C]ever my [F]lot, Thou hast [D7]taught me to [G]say,\nIt is [C]well, [F]it is [G]well with my [C]soul.\n\n[C]It is well [G]with my soul,\nIt is [F]well, it is [G]well with my [C]soul.', 'Guitar / Piano');
  END IF;

  -- 3. Nothing But the Blood (1876)
  SELECT id INTO v_song_id FROM public.songs WHERE slug = 'nothing-but-the-blood';
  IF v_song_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.lyrics WHERE song_id = v_song_id) THEN
    INSERT INTO public.lyrics (song_id, language, version_name, notes)
    VALUES (v_song_id, 'English', 'Traditional (1876 Public Domain)', 'Words by Robert Lowry, 1876')
    RETURNING id INTO v_lyrics_id;

    INSERT INTO public.lyric_sections (lyrics_id, song_id, section_type, section_label, sort_order, content) VALUES
      (v_lyrics_id, v_song_id, 'verse', 'Verse 1', 1, E'What can wash away my sin?\nNothing but the blood of Jesus;\nWhat can make me whole again?\nNothing but the blood of Jesus.'),
      (v_lyrics_id, v_song_id, 'chorus', 'Chorus', 2, E'Oh! precious is the flow\nThat makes me white as snow;\nNo other fount I know,\nNothing but the blood of Jesus.'),
      (v_lyrics_id, v_song_id, 'verse', 'Verse 2', 3, E'For my pardon, this I see,\nNothing but the blood of Jesus;\nFor my cleansing this my plea,\nNothing but the blood of Jesus.'),
      (v_lyrics_id, v_song_id, 'verse', 'Verse 3', 4, E'Nothing can for sin atone,\nNothing but the blood of Jesus;\nNaught of good that I have done,\nNothing but the blood of Jesus.');

    INSERT INTO public.chords (song_id, musical_key, chord_pro_text, instrument) VALUES
      (v_song_id, 'G', E'[G]What can wash a-[Em]way my sin?\n[D]Nothing but the [G]blood of Jesus;\n[G]What can make me [Em]whole again?\n[D]Nothing but the [G]blood of Jesus.\n\n[G]Oh! precious is the [D]flow\nThat makes me white as [G]snow;\nNo other fount I [Em]know,\n[D]Nothing but the [G]blood of Jesus.', 'Guitar / Piano');
  END IF;
END $$;

-- Seed a few public starter templates (idempotent by title for built-in starter templates)
INSERT INTO public.templates (
  title, description, category, slide_count, tags, template_type, is_public, is_featured, payload
)
SELECT v.title, v.description, v.category, v.slide_count, v.tags, v.template_type, v.is_public, v.is_featured, v.payload
FROM (
  VALUES
  (
    'Sanctuary Deep Violet',
    'Clean 16:9 widescreen worship lyric layout with soft violet aura and crisp serif title.',
    'Sunday Worship',
    4,
    ARRAY['16:9', 'Dark', 'Violet', 'Widescreen'],
    'presentation',
    TRUE,
    TRUE,
    '{"aspectRatio":"16:9","width":1920,"height":1080,"slides":[{"label":"Title","background":{"type":"gradient","value":"radial-gradient(circle at 20% 20%, #3a1f63 0%, #101014 65%)"},"elements":[{"type":"text","content":"Holy, Holy, Holy","fontFamily":"Playfair Display","fontSize":96,"color":"#FFFFFF"},{"type":"text","content":"Revelation 4:8 • Sunday Worship","fontFamily":"Inter","fontSize":34,"color":"#C4A5FF"}]},{"label":"Verse 1","background":{"type":"gradient","value":"linear-gradient(135deg, #101014 0%, #26183b 100%)"},"elements":[{"type":"text","content":"Holy, holy, holy! Lord God Almighty!\nEarly in the morning our song shall rise to Thee","fontFamily":"Inter","fontSize":64,"color":"#FFFFFF"}]}]}'::jsonb
  ),
  (
    'Candlelight Adoration',
    'Warm contemplative dark canvas designed for Eucharistic adoration and night prayer.',
    'Adoration',
    3,
    ARRAY['16:9', 'Adoration', 'Prayer', 'Minimal'],
    'presentation',
    TRUE,
    TRUE,
    '{"aspectRatio":"16:9","width":1920,"height":1080,"slides":[{"label":"Opening Reflection","background":{"type":"gradient","value":"linear-gradient(160deg, #121018 0%, #2a1a3d 55%, #16131f 100%)"},"elements":[{"type":"text","content":"Be Still and Know","fontFamily":"Cormorant Garamond","fontSize":88,"color":"#F7F6FA"}]}]}'::jsonb
  ),
  (
    'Vertical Youth Reels',
    '9:16 vertical lyric & scripture slide deck for youth nights and church social displays.',
    'Youth Retreat',
    3,
    ARRAY['9:16', 'Youth', 'Bold', 'Vertical'],
    'presentation',
    TRUE,
    TRUE,
    '{"aspectRatio":"9:16","width":1080,"height":1920,"slides":[{"label":"Youth Night","background":{"type":"gradient","value":"linear-gradient(180deg, #7041A5 0%, #101014 85%)"},"elements":[{"type":"text","content":"Youth Worship Night","fontFamily":"Montserrat","fontSize":84,"color":"#FFFFFF"}]}]}'::jsonb
  ),
  (
    'Print Liturgy Booklet (A4)',
    'High-contrast light background A4 portrait layout ready for print PDF song sheets.',
    'Holy Mass',
    2,
    ARRAY['A4', 'Print', 'Light', 'Liturgy'],
    'slide_layout',
    TRUE,
    TRUE,
    '{"aspectRatio":"a4_portrait","width":1240,"height":1754,"slides":[{"label":"Order of Service","background":{"type":"solid","value":"#F7F6FA"},"elements":[{"type":"text","content":"Sunday Eucharistic Celebration","fontFamily":"Lora","fontSize":56,"color":"#191920"}]}]}'::jsonb
  )
) AS v(title, description, category, slide_count, tags, template_type, is_public, is_featured, payload)
WHERE NOT EXISTS (
  SELECT 1 FROM public.templates t
  WHERE t.title = v.title AND t.creator_id IS NULL
);
