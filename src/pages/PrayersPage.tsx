import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import {
  ArrowLeft,
  BookOpen,
  Clock,
  Copy,
  Flag,
  Heart,
  HeartHandshake,
  Plus,
  Presentation,
  Sparkles,
  Volume2,
  X,
} from 'lucide-react'
import { ReportContentModal } from '../components/community/ReportContentModal'
import { PrayerAudioPlayer } from '../components/prayers/PrayerAudioPlayer'
import { AutoResizeTextarea } from '../components/ui/AutoResizeTextarea'
import { SearchAutocomplete, type SearchSuggestionItem } from '../components/ui/SearchAutocomplete'
import { EmptyState, LoadingState } from '../components/ui/StateViews'
import { useAuth } from '../contexts/AuthContext'
import { useToast } from '../contexts/ToastContext'
import { SEED_PRAYER_CATEGORIES, SEED_PRAYERS, type PrayerCategory, type PrayerItem, type PrayerSuggestion } from '../data/seedPrayers'
import {
  fetchPrayerCatalog,
  fetchPrayerFavouriteIds,
  fetchPrayerSuggestions,
  submitPrayerSuggestion,
  togglePrayerFavourite,
} from '../services/prayerStore'
import { persistDeck } from '../services/studioStore'
import { createDefaultSlide, type PresentationDeck } from '../types/studio'

function isUuid(id: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)
}

export function PrayersPage() {
  const { id } = useParams<{ id?: string }>()
  const { user, isSuperAdmin } = useAuth()
  const { showToast } = useToast()
  const navigate = useNavigate()

  const [loading, setLoading] = useState(false)
  const [categories, setCategories] = useState<PrayerCategory[]>(() => SEED_PRAYER_CATEGORIES)
  const [prayers, setPrayers] = useState<PrayerItem[]>(() => SEED_PRAYERS)
  const [favIds, setFavIds] = useState<string[]>([])
  const [mySuggestions, setMySuggestions] = useState<PrayerSuggestion[]>([])

  const [search, setSearch] = useState('')
  const [selectedCat, setSelectedCat] = useState('All')
  const [selectedLang, setSelectedLang] = useState('All')
  const [onlyFavourites, setOnlyFavourites] = useState(false)
  const [sortBy, setSortBy] = useState<'featured' | 'alpha' | 'duration' | 'newest'>('featured')

  const [suggestOpen, setSuggestOpen] = useState(false)
  const [sugTitle, setSugTitle] = useState('')
  const [sugCatId, setSugCatId] = useState('')
  const [sugLang, setSugLang] = useState('English')
  const [sugScripture, setSugScripture] = useState('')
  const [sugTags, setSugTags] = useState('')
  const [sugBody, setSugBody] = useState('')
  const [submittingSug, setSubmittingSug] = useState(false)
  const [reportingPrayer, setReportingPrayer] = useState<PrayerItem | null>(null)

  const loadData = useCallback(async () => {
    try {
      const [catalog, favs, mine] = await Promise.all([
        fetchPrayerCatalog(false),
        fetchPrayerFavouriteIds(user?.id),
        user ? fetchPrayerSuggestions(false, user.id) : Promise.resolve([]),
      ])
      setCategories(catalog.categories)
      setPrayers(catalog.prayers)
      setFavIds(favs)
      setMySuggestions(mine)
      setSugCatId((prev) => prev || catalog.categories[0]?.id || '')
    } finally {
      setLoading(false)
    }
  }, [user])

  useEffect(() => {
    void loadData()
  }, [loadData])

  const selectedPrayer = useMemo(
    () => (id ? prayers.find((p) => p.id === id || p.slug === id) || null : null),
    [id, prayers]
  )

  const languages = useMemo(
    () => ['All', ...Array.from(new Set(prayers.map((p) => p.language).filter(Boolean)))],
    [prayers]
  )

  const filteredPrayers = useMemo(() => {
    const q = search.trim().toLowerCase()
    const list = prayers.filter((p) => {
      if (selectedCat !== 'All' && p.category_id !== selectedCat) return false
      if (selectedLang !== 'All' && p.language !== selectedLang) return false
      if (onlyFavourites && !favIds.includes(p.id)) return false
      if (!q) return true
      return (
        p.title.toLowerCase().includes(q) ||
        p.subtitle.toLowerCase().includes(q) ||
        p.body.toLowerCase().includes(q) ||
        p.scripture_ref.toLowerCase().includes(q) ||
        p.author_attribution.toLowerCase().includes(q) ||
        (p.tags || []).some((t) => t.toLowerCase().includes(q))
      )
    })

    return [...list].sort((a, b) => {
      if (sortBy === 'alpha') return a.title.localeCompare(b.title)
      if (sortBy === 'duration') return a.estimated_seconds - b.estimated_seconds
      if (sortBy === 'newest') return b.created_at.localeCompare(a.created_at)
      if (a.is_featured !== b.is_featured) return a.is_featured ? -1 : 1
      return a.sort_order - b.sort_order
    })
  }, [prayers, search, selectedCat, selectedLang, onlyFavourites, favIds, sortBy])

  const categoryById = useMemo(() => new Map(categories.map((c) => [c.id, c])), [categories])

  const handleToggleFavourite = async (prayerId: string) => {
    if (!user) {
      navigate('/auth?redirect=%2Fprayers')
      return
    }
    const isFav = favIds.includes(prayerId)
    const res = await togglePrayerFavourite(user.id, prayerId, isFav)
    setFavIds(res.ids)
    if (res.error) showToast(res.error, 'error')
    else showToast(isFav ? 'Removed from Prayer Favourites.' : 'Saved to Prayer Favourites.', 'success')
  }

  const handleSendToStudio = async (prayer: PrayerItem) => {
    if (!user) {
      navigate('/auth?redirect=%2Fprayers')
      return
    }
    const deckId = `deck-${crypto.randomUUID()}`
    const stanzas = prayer.body
      .split(/\n{2,}/)
      .map((s) => s.trim())
      .filter(Boolean)
    const slides = (stanzas.length > 0 ? stanzas : [prayer.body]).map((stanza, i) =>
      createDefaultSlide(
        i === 0 ? prayer.title : `${prayer.title} (${i + 1})`,
        stanza,
        i === 0 && prayer.scripture_ref ? `${prayer.title} — ${prayer.scripture_ref}` : prayer.scripture_ref
      )
    )
    const deck: PresentationDeck = {
      id: deckId,
      title: prayer.title,
      contentCategory: 'prayer_slide',
      aspectRatio: '16:9',
      width: 1920,
      height: 1080,
      unit: 'px',
      headerFooter: {},
      slides,
      updatedAt: new Date().toISOString(),
    }
    await persistDeck(deck, user.id)
    showToast('Prayer deck created in Presentation Studio.', 'success')
    navigate(`/studio/${deckId}`)
  }

  const handleSubmitSuggestion = async (e: FormEvent) => {
    e.preventDefault()
    if (!user) {
      navigate('/auth?redirect=%2Fprayers')
      return
    }
    if (!sugTitle.trim() || !sugBody.trim()) {
      showToast('Please enter both a prayer title and prayer text.', 'error')
      return
    }
    setSubmittingSug(true)
    try {
      const res = await submitPrayerSuggestion({
        userId: user.id,
        categoryId: sugCatId || null,
        title: sugTitle,
        body: sugBody,
        scriptureRef: sugScripture,
        language: sugLang,
        tags: sugTags.split(',').map((t) => t.trim()).filter(Boolean),
      })
      if (res.error) {
        showToast(res.error, 'error')
      } else {
        showToast('Prayer submitted for Owner/Superadmin review before publication.', 'success')
        setSuggestOpen(false)
        setSugTitle('')
        setSugScripture('')
        setSugTags('')
        setSugBody('')
        await loadData()
      }
    } finally {
      setSubmittingSug(false)
    }
  }

  if (loading) {
    return <LoadingState label="Loading public prayer library..." />
  }

  // Dedicated Prayer Detail View (/prayers/:id)
  if (id) {
    if (!selectedPrayer) {
      return (
        <div className="max-w-4xl mx-auto space-y-4">
          <Link to="/prayers" className="inline-flex items-center gap-1.5 text-xs text-[#C4A5FF] hover:underline">
            <ArrowLeft className="h-3.5 w-3.5" /> Back to Prayer Library
          </Link>
          <EmptyState
            title="Prayer not found"
            description="This prayer may have been moved or removed by moderators."
          />
        </div>
      )
    }

    const cat = selectedPrayer.category_id ? categoryById.get(selectedPrayer.category_id) : undefined
    const isFav = favIds.includes(selectedPrayer.id)
    const paragraphs = selectedPrayer.body.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean)

    return (
      <div className="max-w-4xl mx-auto space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Link
            to="/prayers"
            className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--lc-border)] hover:border-[#8B5CF6] px-3.5 py-2 text-xs font-semibold"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> All Prayers
          </Link>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <button
              type="button"
              onClick={() => void handleToggleFavourite(selectedPrayer.id)}
              className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 font-semibold ${
                isFav
                  ? 'border-pink-500/50 bg-pink-500/15 text-pink-300'
                  : 'border-[var(--lc-border)] hover:border-[#8B5CF6]'
              }`}
            >
              <Heart className={`h-3.5 w-3.5 ${isFav ? 'fill-current' : ''}`} />
              {isFav ? 'Favourited' : 'Save Favourite'}
            </button>
            <button
              type="button"
              onClick={() => {
                void navigator.clipboard?.writeText(`${selectedPrayer.title}\n\n${selectedPrayer.body}`)
                showToast('Prayer copied to clipboard.', 'success')
              }}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--lc-border)] hover:border-[#8B5CF6] px-3 py-2 font-semibold"
            >
              <Copy className="h-3.5 w-3.5" /> Copy Text
            </button>
            <button
              type="button"
              onClick={() => void handleSendToStudio(selectedPrayer)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#7041A5] to-[#8B5CF6] text-white px-3.5 py-2 font-semibold"
            >
              <Presentation className="h-3.5 w-3.5" /> Open in Studio
            </button>
            {user && isUuid(selectedPrayer.id) ? (
              <button
                type="button"
                onClick={() => setReportingPrayer(selectedPrayer)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-amber-500/35 text-amber-300 hover:bg-amber-500/10 px-3 py-2 font-semibold"
              >
                <Flag className="h-3.5 w-3.5" /> Report
              </button>
            ) : null}
          </div>
        </div>

        <article className="lc-card p-6 sm:p-8 space-y-6">
          <header className="space-y-2 border-b border-[var(--lc-border)] pb-5">
            <div className="flex flex-wrap items-center gap-2 text-[11px]">
              {cat ? (
                <span
                  className="rounded-full px-2.5 py-0.5 font-semibold text-white"
                  style={{ backgroundColor: `${cat.color_hex}44`, border: `1px solid ${cat.color_hex}88` }}
                >
                  {cat.name}
                </span>
              ) : null}
              <span className="rounded-full border border-[var(--lc-border)] px-2.5 py-0.5">
                {selectedPrayer.language}
              </span>
              <span className="inline-flex items-center gap-1 text-[var(--lc-text-muted)]">
                <Clock className="h-3 w-3" /> ~{selectedPrayer.estimated_seconds}s read
              </span>
            </div>
            <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight">{selectedPrayer.title}</h1>
            {selectedPrayer.subtitle ? (
              <p className="text-sm text-[var(--lc-text-muted)]">{selectedPrayer.subtitle}</p>
            ) : null}
            <div className="flex flex-wrap items-center gap-3 pt-1 text-xs text-[var(--lc-text-muted)]">
              <span>Attribution: {selectedPrayer.author_attribution}</span>
              {selectedPrayer.scripture_ref ? (
                <Link
                  to={`/bible?search=${encodeURIComponent(selectedPrayer.scripture_ref)}`}
                  className="inline-flex items-center gap-1 text-[#C4A5FF] hover:underline font-medium"
                >
                  <BookOpen className="h-3.5 w-3.5" /> {selectedPrayer.scripture_ref}
                </Link>
              ) : null}
            </div>
          </header>

          <PrayerAudioPlayer
            prayerId={selectedPrayer.id}
            prayerSlug={selectedPrayer.slug}
            defaultLanguage={selectedPrayer.language}
          />

          <div className="space-y-4 text-base sm:text-lg leading-relaxed font-serif text-zinc-100">
            {paragraphs.map((para, i) => (
              <p key={i} className="whitespace-pre-line rounded-xl p-3">
                {para}
              </p>
            ))}
          </div>
        </article>

        {reportingPrayer ? (
          <ReportContentModal
            contentType="prayer"
            contentId={reportingPrayer.id}
            contentLabel={reportingPrayer.title}
            onClose={() => setReportingPrayer(null)}
            onSubmitted={(msg) => showToast(msg, 'success')}
          />
        ) : null}
      </div>
    )
  }

  // Browse Library View (/prayers)
  return (
    <div className="max-w-6xl mx-auto space-y-6">
      <div className="rounded-3xl border border-[#8B5CF6]/30 bg-gradient-to-br from-[#1B1230] via-[#171522] to-[#121118] p-6 sm:p-8 text-white flex flex-col lg:flex-row lg:items-center justify-between gap-5">
        <div className="space-y-2 max-w-2xl">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-[#C4A5FF]/35 bg-[#7041A5]/30 px-3 py-1 text-[11px] font-semibold text-[#E2D4FF]">
            <HeartHandshake className="h-3.5 w-3.5" /> Public Prayer Treasury &amp; Natural Voice Narration
          </span>
          <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight">Christian Prayers &amp; Liturgy</h1>
          <p className="text-xs sm:text-sm text-zinc-300 leading-relaxed">
            Browse curated daily, devotional, and congregational prayers with expressive female or male voice recitation, scripture links, and slide-ready worship projection.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {user ? (
            <button
              type="button"
              onClick={() => setSuggestOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#7041A5] to-[#8B5CF6] text-white px-4 py-2.5 text-xs font-semibold shadow-lg hover:brightness-110"
            >
              <Plus className="h-4 w-4" /> Suggest a Prayer
            </button>
          ) : (
            <Link
              to="/auth?redirect=%2Fprayers"
              className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#7041A5] to-[#8B5CF6] text-white px-4 py-2.5 text-xs font-semibold"
            >
              Sign In to Save &amp; Suggest
            </Link>
          )}
          {isSuperAdmin ? (
            <Link
              to="/admin?tab=prayers"
              className="inline-flex items-center gap-1.5 rounded-xl border border-white/20 bg-white/10 hover:bg-white/15 px-3.5 py-2.5 text-xs font-semibold"
            >
              Manage Prayers
            </Link>
          ) : null}
        </div>
      </div>

      {/* Category Sections Strip */}
      <div className="flex flex-wrap gap-2 text-xs">
        <button
          type="button"
          onClick={() => setSelectedCat('All')}
          className={`rounded-xl px-3 py-1.5 font-semibold border transition ${
            selectedCat === 'All'
              ? 'bg-[#7041A5] border-[#8B5CF6] text-white'
              : 'border-[var(--lc-border)] hover:border-[#8B5CF6]'
          }`}
        >
          All Categories ({prayers.length})
        </button>
        {categories.map((c) => {
          const count = prayers.filter((p) => p.category_id === c.id).length
          return (
            <button
              key={c.id}
              type="button"
              onClick={() => setSelectedCat(c.id)}
              className={`rounded-xl px-3 py-1.5 font-semibold border transition inline-flex items-center gap-1.5 ${
                selectedCat === c.id
                  ? 'bg-[#7041A5] border-[#8B5CF6] text-white'
                  : 'border-[var(--lc-border)] hover:border-[#8B5CF6]'
              }`}
            >
              <span className="h-2 w-2 rounded-full" style={{ backgroundColor: c.color_hex }} />
              {c.name} ({count})
            </button>
          )
        })}
      </div>

      {/* Search, Language, Favourites & Sort Controls */}
      <div className="lc-card p-3 flex flex-wrap items-center gap-2 text-xs">
        <SearchAutocomplete
          className="flex-1 min-w-[200px]"
          ariaLabel="Search prayers"
          value={search}
          onChange={setSearch}
          suggestions={prayers.map((pr): SearchSuggestionItem => ({
            id: pr.slug || pr.id,
            label: pr.title,
            sublabel: `${pr.language} • ${pr.scripture_ref || pr.author_attribution}`,
            badge: `~${pr.estimated_seconds}s`,
            keywords: (pr.tags || []).join(' '),
          }))}
          onSelectSuggestion={(item) => navigate(`/prayers/${encodeURIComponent(item.id)}`)}
          emptySuggestionText="No matching prayers found."
          emptyActionLabel="Suggest a Prayer"
          onEmptyAction={(q) => {
            setSugTitle(q)
            setSuggestOpen(true)
          }}
          inputClassName="py-2 text-xs"
          placeholder="Search prayers by topic, phrase, scripture, or tag..."
        />
        <select
          aria-label="Filter prayer language"
          value={selectedLang}
          onChange={(e) => setSelectedLang(e.target.value)}
          className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2"
        >
          {languages.map((l) => (
            <option key={l} value={l}>
              {l === 'All' ? 'All Languages' : l}
            </option>
          ))}
        </select>
        <select
          aria-label="Sort prayers"
          value={sortBy}
          onChange={(e) => setSortBy(e.target.value as 'featured' | 'alpha' | 'duration' | 'newest')}
          className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2 font-semibold"
        >
          <option value="featured">Sort: Featured &amp; Order</option>
          <option value="alpha">Alphabetical (A → Z)</option>
          <option value="duration">Shortest Read First</option>
          <option value="newest">Newest Added</option>
        </select>
        <button
          type="button"
          onClick={() => setOnlyFavourites((v) => !v)}
          className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 font-semibold ${
            onlyFavourites
              ? 'border-pink-500/50 bg-pink-500/15 text-pink-300'
              : 'border-[var(--lc-border)] hover:border-[#8B5CF6]'
          }`}
        >
          <Heart className={`h-3.5 w-3.5 ${onlyFavourites ? 'fill-current' : ''}`} />
          Favourites ({favIds.length})
        </button>
      </div>

      {/* Prayer Grid */}
      {filteredPrayers.length === 0 ? (
        <EmptyState
          title="No matching prayers"
          description="Try clearing your search or switching category/favourite filters."
        />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {filteredPrayers.map((p) => {
            const cat = p.category_id ? categoryById.get(p.category_id) : undefined
            const isFav = favIds.includes(p.id)
            return (
              <div key={p.id} className="lc-card lc-hover-card p-5 flex flex-col justify-between gap-4">
                <div className="space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                      {cat ? (
                        <span
                          className="rounded-full px-2 py-0.5 font-semibold"
                          style={{
                            backgroundColor: `${cat.color_hex}25`,
                            color: '#E2D4FF',
                            border: `1px solid ${cat.color_hex}55`,
                          }}
                        >
                          {cat.name}
                        </span>
                      ) : null}
                      {p.is_featured ? (
                        <span className="inline-flex items-center gap-0.5 rounded-full bg-amber-500/15 text-amber-300 px-2 py-0.5 font-semibold">
                          <Sparkles className="h-2.5 w-2.5" /> Featured
                        </span>
                      ) : null}
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleToggleFavourite(p.id)}
                      aria-label={isFav ? `Remove ${p.title} from favourites` : `Save ${p.title} to favourites`}
                      className={`p-1.5 rounded-lg border transition ${
                        isFav
                          ? 'border-pink-500/40 bg-pink-500/15 text-pink-300'
                          : 'border-[var(--lc-border)] text-[var(--lc-text-muted)] hover:text-[var(--lc-text)]'
                      }`}
                    >
                      <Heart className={`h-3.5 w-3.5 ${isFav ? 'fill-current' : ''}`} />
                    </button>
                  </div>

                  <div>
                    <Link to={`/prayers/${p.id}`} className="font-bold text-base hover:text-[#C4A5FF] transition block">
                      {p.title}
                    </Link>
                    {p.subtitle ? (
                      <p className="text-[11px] text-[var(--lc-text-muted)] mt-0.5">{p.subtitle}</p>
                    ) : null}
                  </div>

                  <p className="text-xs text-zinc-300/90 line-clamp-3 leading-relaxed whitespace-pre-line">{p.body}</p>
                </div>

                <div className="space-y-2 pt-3 border-t border-[var(--lc-border)] text-[11px]">
                  <div className="flex items-center justify-between text-[var(--lc-text-muted)]">
                    <span>{p.scripture_ref || p.author_attribution}</span>
                    <span>
                      {p.language} • ~{p.estimated_seconds}s
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <Link
                      to={`/prayers/${p.id}`}
                      className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#7041A5] hover:bg-[#8B5CF6] text-white py-2 font-semibold transition"
                    >
                      <Volume2 className="h-3.5 w-3.5" /> Read &amp; Listen
                    </Link>
                    <button
                      type="button"
                      onClick={() => void handleSendToStudio(p)}
                      title="Open in Presentation Studio"
                      className="rounded-xl border border-[var(--lc-border)] hover:border-[#8B5CF6] p-2"
                    >
                      <Presentation className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            )
          })}
        </div>
      )}

      {/* User's Own Pending / Reviewed Prayer Suggestions Status */}
      {user && mySuggestions.length > 0 ? (
        <div className="lc-card p-5 space-y-2.5 text-xs">
          <h2 className="font-bold text-sm">My Prayer Suggestions</h2>
          <div className="space-y-2">
            {mySuggestions.map((s) => (
              <div
                key={s.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2"
              >
                <div>
                  <p className="font-semibold">{s.title}</p>
                  {s.reviewer_notes ? (
                    <p className="text-[11px] text-[var(--lc-text-muted)]">Reviewer note: {s.reviewer_notes}</p>
                  ) : null}
                </div>
                <span
                  className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold uppercase ${
                    s.status === 'approved'
                      ? 'bg-emerald-500/15 text-emerald-300'
                      : s.status === 'rejected'
                        ? 'bg-red-500/15 text-red-300'
                        : 'bg-amber-500/15 text-amber-300'
                  }`}
                >
                  {s.status}
                </span>
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {/* Suggest a Prayer Modal */}
      {suggestOpen ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Suggest a Prayer"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
        >
          <form onSubmit={handleSubmitSuggestion} className="lc-card max-w-lg w-full p-6 space-y-3 text-xs">
            <div className="flex items-center justify-between">
              <h2 className="font-bold text-base">Suggest a Public Prayer</h2>
              <button type="button" onClick={() => setSuggestOpen(false)} aria-label="Close suggestion form">
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="text-[11px] text-[var(--lc-text-muted)]">
              Submitted prayers stay private in review until approved by the Owner or a Superadmin.
            </p>
            <input
              required
              value={sugTitle}
              onChange={(e) => setSugTitle(e.target.value)}
              placeholder="Prayer title"
              className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2 text-sm"
            />
            <div className="grid grid-cols-2 gap-2">
              <select
                value={sugCatId}
                onChange={(e) => setSugCatId(e.target.value)}
                className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2"
              >
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
              <input
                value={sugLang}
                onChange={(e) => setSugLang(e.target.value)}
                placeholder="Language (English, Konkani, Hindi)"
                className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2"
              />
            </div>
            <input
              value={sugScripture}
              onChange={(e) => setSugScripture(e.target.value)}
              placeholder="Scripture Reference (optional)"
              className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2"
            />
            <input
              value={sugTags}
              onChange={(e) => setSugTags(e.target.value)}
              placeholder="Tags (comma-separated)"
              className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2"
            />
            <AutoResizeTextarea
              required
              minRows={5}
              value={sugBody}
              onChange={(e) => setSugBody(e.target.value)}
              placeholder="Write the prayer..."
              className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] p-3 text-sm"
            />
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setSuggestOpen(false)}
                className="rounded-xl border border-[var(--lc-border)] px-4 py-2 font-semibold"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submittingSug}
                className="rounded-xl bg-gradient-to-r from-[#7041A5] to-[#8B5CF6] text-white px-4 py-2 font-semibold disabled:opacity-50"
              >
                {submittingSug ? 'Submitting...' : 'Submit for Moderation'}
              </button>
            </div>
          </form>
        </div>
      ) : null}
    </div>
  )
}
