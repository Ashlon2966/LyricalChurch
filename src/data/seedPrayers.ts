export interface PrayerCategory {
  id: string
  slug: string
  name: string
  description: string
  icon_name: string
  color_hex: string
  sort_order: number
}

export interface PrayerItem {
  id: string
  category_id: string | null
  slug: string
  title: string
  subtitle: string
  body: string
  scripture_ref: string
  author_attribution: string
  language: string
  tags: string[]
  sort_order: number
  is_featured: boolean
  is_published: boolean
  estimated_seconds: number
  created_at: string
  updated_at?: string
}

export interface PrayerSuggestion {
  id: string
  submitted_by: string
  category_id: string | null
  title: string
  body: string
  scripture_ref: string
  language: string
  tags: string[]
  status: 'pending' | 'approved' | 'rejected'
  reviewer_notes: string
  reviewed_by?: string | null
  reviewed_at?: string | null
  published_prayer_id?: string | null
  created_at: string
}

export const SEED_PRAYER_CATEGORIES: PrayerCategory[] = [
  {
    id: 'pray-cat-adoration',
    slug: 'adoration-praise',
    name: 'Adoration & Praise',
    description: 'Reverent worship prayers lifting the holiness, majesty, and love of God.',
    icon_name: 'sparkles',
    color_hex: '#8B5CF6',
    sort_order: 1,
  },
  {
    id: 'pray-cat-morning-evening',
    slug: 'morning-evening',
    name: 'Morning & Evening',
    description: 'Daily prayers to dedicate the morning hours and close the day in peace.',
    icon_name: 'sun',
    color_hex: '#F59E0B',
    sort_order: 2,
  },
  {
    id: 'pray-cat-mercy-grace',
    slug: 'repentance-grace',
    name: 'Repentance & Mercy',
    description: 'Confession, humility, and resting in the forgiving mercy of Christ.',
    icon_name: 'heart',
    color_hex: '#EC4899',
    sort_order: 3,
  },
  {
    id: 'pray-cat-intercession',
    slug: 'intercession-healing',
    name: 'Intercession & Healing',
    description: 'Standing in faith for physical healing, weary hearts, families, and neighbors.',
    icon_name: 'shield',
    color_hex: '#10B981',
    sort_order: 4,
  },
  {
    id: 'pray-cat-guidance',
    slug: 'guidance-wisdom',
    name: 'Guidance & Wisdom',
    description: 'Seeking clarity, discernment, and steady obedience in daily decisions.',
    icon_name: 'compass',
    color_hex: '#38BDF8',
    sort_order: 5,
  },
  {
    id: 'pray-cat-liturgy',
    slug: 'church-liturgy',
    name: 'Church & Service Liturgy',
    description: 'Corporate congregational prayers across English, Konkani, and Hindi.',
    icon_name: 'book',
    color_hex: '#A855F7',
    sort_order: 6,
  },
]

export const SEED_PRAYERS: PrayerItem[] = [
  {
    id: 'pray-lords-prayer',
    category_id: 'pray-cat-adoration',
    slug: 'the-lords-prayer',
    title: "The Lord's Prayer",
    subtitle: 'Model prayer taught by Jesus Christ',
    body: `Our Father in heaven, hallowed be Your name.

Your kingdom come, Your will be done, on earth as it is in heaven.

Give us today our daily bread.
Forgive us our debts, as we also have forgiven our debtors.

And lead us not into temptation, but deliver us from the evil one. For Yours is the kingdom, the power, and the glory, forever and ever. Amen.`,
    scripture_ref: 'Matthew 6:9-13',
    author_attribution: 'Holy Scripture',
    language: 'English',
    tags: ['scripture', 'liturgy', 'daily'],
    sort_order: 1,
    is_featured: true,
    is_published: true,
    estimated_seconds: 38,
    created_at: '2026-01-01T00:00:00Z',
  },
  {
    id: 'pray-morning-dedication',
    category_id: 'pray-cat-morning-evening',
    slug: 'morning-dedication-for-worship',
    title: 'Morning Prayer of Dedication',
    subtitle: 'Opening the day in quiet surrender',
    body: `Heavenly Father, thank You for the quiet gift of a new morning and the breath of life within us.

Before our hands begin their work and our minds race ahead to today's responsibilities, we still our hearts before You. Establish the work of our hands. Guard our tongues with kindness, our eyes with compassion, and our steps with integrity.

Whether today brings joyful song or unseen trials, teach us to walk faithfully beside Jesus our Shepherd. Amen.`,
    scripture_ref: 'Psalm 5:3',
    author_attribution: 'LyricalChurch Liturgy',
    language: 'English',
    tags: ['morning', 'devotion', 'consecration'],
    sort_order: 2,
    is_featured: true,
    is_published: true,
    estimated_seconds: 44,
    created_at: '2026-01-02T00:00:00Z',
  },
  {
    id: 'pray-evening-vespers',
    category_id: 'pray-cat-morning-evening',
    slug: 'evening-peace-and-rest',
    title: 'Evening Prayer for Peace & Rest',
    subtitle: 'Releasing anxieties at nightfall',
    body: `Lord Jesus Christ, Shepherd who neither slumbers nor sleeps, evening settles around us now.

We place into Your nail-scarred hands everything left unfinished today: every conversation we wish we had spoken gentler, every burden too heavy for our shoulders, and every person we love near and far.

Wash us clean in Your mercy, quiet anxious thoughts, and watch over our households through the night until morning light. Amen.`,
    scripture_ref: 'Psalm 4:8',
    author_attribution: 'Evening Vespers Tradition',
    language: 'English',
    tags: ['evening', 'peace', 'rest'],
    sort_order: 3,
    is_featured: false,
    is_published: true,
    estimated_seconds: 42,
    created_at: '2026-01-03T00:00:00Z',
  },
  {
    id: 'pray-st-francis',
    category_id: 'pray-cat-intercession',
    slug: 'instrument-of-your-peace',
    title: 'Prayer for Peace & Selfless Love',
    subtitle: 'Classic prayer of humble service',
    body: `Lord, make us instruments of Your peace.
Where there is hatred, let us sow love;
where there is injury, pardon;
where there is doubt, faith;
where there is despair, hope;
where there is darkness, light;
where there is sadness, joy.

O Divine Master, grant that we may not so much seek to be consoled as to console, to be understood as to understand, to be loved as to love. For it is in giving that we receive; it is in pardoning that we are pardoned. Amen.`,
    scripture_ref: 'Romans 12:18',
    author_attribution: 'Public Domain Classic',
    language: 'English',
    tags: ['peace', 'love', 'service'],
    sort_order: 4,
    is_featured: true,
    is_published: true,
    estimated_seconds: 46,
    created_at: '2026-01-04T00:00:00Z',
  },
  {
    id: 'pray-mercy-psalm-51',
    category_id: 'pray-cat-mercy-grace',
    slug: 'create-in-me-a-clean-heart',
    title: 'Prayer for a Clean Heart',
    subtitle: 'Inspired by Psalm 51',
    body: `Have mercy upon us, O God, according to Your unfailing love; according to Your great compassion, blot out our transgressions.

We confess that we have wandered in thought, word, and silence. Yet You desire truth in the inward parts and welcome a broken and contrite spirit.

Create in me a pure heart, O God, and renew a steadfast spirit within me. Restore to me the joy of Your salvation, and grant me a willing spirit to sustain me. Amen.`,
    scripture_ref: 'Psalm 51:10-12',
    author_attribution: 'Psalter Liturgy',
    language: 'English',
    tags: ['repentance', 'mercy', 'grace'],
    sort_order: 5,
    is_featured: false,
    is_published: true,
    estimated_seconds: 44,
    created_at: '2026-01-05T00:00:00Z',
  },
  {
    id: 'pray-healing-comfort',
    category_id: 'pray-cat-intercession',
    slug: 'healing-and-strength-for-the-weary',
    title: 'Prayer for Healing & Comfort',
    subtitle: 'Holding the sick and suffering before God',
    body: `Great Physician, Compassionate Savior, we lift before You those whose bodies ache, whose nights feel long, and whose courage wears thin.

Lay Your healing hand upon every frail frame. Guide doctors, nurses, and caregivers with wisdom and tenderness. Where grief sits heavily at the bedside, wrap mourning hearts in the quiet assurance that nothing can separate us from Your love in Christ Jesus.

Renew their strength like the eagle's, and breathe steady hope into their homes today. Amen.`,
    scripture_ref: 'Isaiah 40:29-31',
    author_attribution: 'Pastoral Care Liturgy',
    language: 'English',
    tags: ['healing', 'comfort', 'intercession'],
    sort_order: 6,
    is_featured: false,
    is_published: true,
    estimated_seconds: 48,
    created_at: '2026-01-06T00:00:00Z',
  },
  {
    id: 'pray-guidance-wisdom',
    category_id: 'pray-cat-guidance',
    slug: 'prayer-for-wisdom-and-discernment',
    title: 'Prayer for Wisdom & Direction',
    subtitle: 'Before important choices and ministry planning',
    body: `Lord of Wisdom, You promised that whoever lacks wisdom may ask of You, and You give generously without finding fault.

Quiet every proud impulse and fearful whisper inside us. Give clear discernment for the path ahead. Open the doors You intend us to walk through, and gracefully close the ones that would draw us away from Your purpose.

Teach us to trust You with all our heart and lean not on our own understanding, knowing You make straight the paths of those who honour You. Amen.`,
    scripture_ref: 'Proverbs 3:5-6',
    author_attribution: 'Devotional Treasury',
    language: 'English',
    tags: ['wisdom', 'guidance', 'decisions'],
    sort_order: 7,
    is_featured: false,
    is_published: true,
    estimated_seconds: 45,
    created_at: '2026-01-07T00:00:00Z',
  },
  {
    id: 'pray-worship-team',
    category_id: 'pray-cat-liturgy',
    slug: 'before-leading-worship',
    title: "Worship Team's Prayer Before Service",
    subtitle: 'For singers, musicians, and media stewards',
    body: `Holy Father, thank You for trusting us with the privilege of serving Your church in song, scripture, and media.

Cleanse us from seeking applause or worrying over perfection. Let every chord played, every lyric projected, and every prayer spoken draw eyes away from ourselves and firmly onto Jesus Christ, the Lamb who was slain and risen.

Bind our ministry team together in humility and joy, and anoint this gathering to meet You in spirit and in truth. Amen.`,
    scripture_ref: 'John 4:23-24',
    author_attribution: 'Worship Ministry Prayer',
    language: 'English',
    tags: ['worship', 'choir', 'media', 'ministry'],
    sort_order: 8,
    is_featured: true,
    is_published: true,
    estimated_seconds: 44,
    created_at: '2026-01-08T00:00:00Z',
  },
  {
    id: 'pray-konkani-amchea-bapa',
    category_id: 'pray-cat-liturgy',
    slug: 'amchea-bapa-konkani-prayer',
    title: 'Amchea Bapa (Konkani Congregational Prayer)',
    subtitle: 'Traditional Konkani worship prayer',
    body: `Amchea Bapa, sorginchea Rakhnnea, Tujem nanv povitr zaum.

Tujem raj amche sovem ieum, Tuji khuxi sorgar zata toxi sonvsarantui zaum.

Aiz amcho dispotto gras amkam di, ani ami amcher chukleleank bhogsitat toxem amchim patkam bhogsi. Amkam tallnnent poddonk dium naka, punn vaittantlim amkam nivar. Amen.`,
    scripture_ref: 'Matev 6:9-13',
    author_attribution: 'Konkani Church Liturgy',
    language: 'Konkani',
    tags: ['konkani', 'liturgy', 'congregational'],
    sort_order: 9,
    is_featured: true,
    is_published: true,
    estimated_seconds: 38,
    created_at: '2026-01-09T00:00:00Z',
  },
  {
    id: 'pray-hindi-aradhana',
    category_id: 'pray-cat-liturgy',
    slug: 'prabhu-ki-stuti-hindi-prayer',
    title: 'Prabhu Ki Stuti Aur Samarpit Prarthana',
    subtitle: 'Hindi worship invocation prayer',
    body: `He Swargiya Pita, hum Tere pavitra naam ki stuti aur aaradhana karte hain.

Tu hi srishti ka Karta aur hamara Uddharkarta hai. Aaj ki is sangati mein Tu apni Pavitra Aatma se hamare dilon ko bhar de.

Hamari binti aur geet Tere singhasan ke samne ek madhur bhent ki tarah grahan kiye jayein. Prabhu Yeshu Masih ke pavitra naam mein, Amen.`,
    scripture_ref: 'Bhajan Sanhita 100:4',
    author_attribution: 'Hindi Worship Liturgy',
    language: 'Hindi',
    tags: ['hindi', 'aradhana', 'invocation'],
    sort_order: 10,
    is_featured: false,
    is_published: true,
    estimated_seconds: 36,
    created_at: '2026-01-10T00:00:00Z',
  },
]
