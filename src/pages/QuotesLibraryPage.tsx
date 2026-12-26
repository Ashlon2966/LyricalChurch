import { useEffect, useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { MessageSquare, Plus, Presentation, Quote, Trash2 } from 'lucide-react'
import { CommentsSection } from '../components/community/CommentsSection'
import { SearchAutocomplete, type SearchSuggestionItem } from '../components/ui/SearchAutocomplete'
import { EmptyState, LoadingState } from '../components/ui/StateViews'
import { AutoResizeTextarea } from '../components/ui/AutoResizeTextarea'
import { useAuth } from '../contexts/AuthContext'
import { useToast } from '../contexts/ToastContext'
import { validateRequiredText } from '../lib/formValidation'
import { getSupabaseErrorMessage, supabase } from '../lib/supabase'
import { submitDeletionRequest } from '../services/deletionRequestsStore'
import { persistDeck } from '../services/studioStore'
import { createDefaultSlide, createDefaultTextStyle, type PresentationDeck } from '../types/studio'

interface QuoteItem {
  id: string
  quote_text: string
  author: string
  source: string
  category: string
  language: string
  tags: string[]
  created_by?: string | null
}

const FALLBACK_PD_QUOTES: QuoteItem[] = [
  {
    id: 'pd-1',
    quote_text: 'Thou hast made us for Thyself, O Lord, and our heart is restless until it finds its rest in Thee.',
    author: 'Augustine of Hippo',
    source: 'Confessions (c. 397 AD)',
    category: 'Prayer & Adoration',
    language: 'English',
    tags: ['rest', 'adoration'],
  },
  {
    id: 'pd-2',
    quote_text: 'Next to the Word of God, the noble art of music is the greatest treasure in the world.',
    author: 'Martin Luther',
    source: 'Preface to Symphoniae Iucundae (1538)',
    category: 'Worship & Music',
    language: 'English',
    tags: ['music', 'worship'],
  },
  {
    id: 'pd-3',
    quote_text: "God's work done in God's way will never lack God's supplies.",
    author: 'J. Hudson Taylor',
    source: 'China Inland Mission Writings (19th c.)',
    category: 'Ministry & Service',
    language: 'English',
    tags: ['faith', 'service'],
  },
  {
    id: 'pd-4',
    quote_text: 'Begin your day with God; kneel down in prayer and seek His face before speaking to any other.',
    author: 'Charles H. Spurgeon',
    source: 'Morning by Morning (1865)',
    category: 'Prayer & Adoration',
    language: 'English',
    tags: ['prayer', 'devotion'],
  },
]

export function QuotesLibraryPage() {
  const { user, isPlatformAdmin, isSuspended } = useAuth()
  const { showToast } = useToast()
  const navigate = useNavigate()
  const [quotes, setQuotes] = useState<QuoteItem[]>(FALLBACK_PD_QUOTES)
  const [loading, setLoading] = useState(true)
  const [submitting, setSubmitting] = useState(false)
  const [search, setSearch] = useState('')
  const [catFilter, setCatFilter] = useState('All')
  const [sortMode, setSortMode] = useState<'recent' | 'alpha' | 'author'>('recent')
  const [quoteText, setQuoteText] = useState('')
  const [author, setAuthor] = useState('')
  const [source, setSource] = useState('')
  const [category, setCategory] = useState('Faith & Grace')
  const [openCommentsId, setOpenCommentsId] = useState<string | null>(null)

  useEffect(() => {
    if (!supabase) {
      setLoading(false)
      return
    }
    void (async () => {
      try {
        const { data } = await supabase
          .from('christian_quotes')
          .select('*')
          .eq('is_public', true)
          .order('created_at', { ascending: false })
        if (data && data.length > 0) setQuotes(data as QuoteItem[])
      } finally {
        setLoading(false)
      }
    })()
  }, [])

  const handleAdd = async (e: FormEvent) => {
    e.preventDefault()
    if (submitting) return
    const textCheck = validateRequiredText(quoteText, 'Quote text', { minLength: 3, maxLength: 1000 })
    if (!textCheck.ok) {
      showToast(textCheck.error || 'Please enter a valid quote.', 'error')
      return
    }
    const authorCheck = validateRequiredText(author, 'Author', { minLength: 2, maxLength: 120 })
    if (!authorCheck.ok) {
      showToast(authorCheck.error || 'Please enter the quote author.', 'error')
      return
    }
    const draftItem: QuoteItem = {
      id: crypto.randomUUID(),
      quote_text: textCheck.value,
      author: authorCheck.value,
      source: source.trim(),
      category,
      language: 'English',
      tags: [],
    }
    setSubmitting(true)
    try {
      if (supabase && user) {
        const { data, error: insErr } = await supabase
          .from('christian_quotes')
          .insert({
            quote_text: draftItem.quote_text,
            author: draftItem.author,
            source: draftItem.source,
            category: draftItem.category,
            language: 'English',
            is_public: true,
            created_by: user.id,
          })
          .select('*')
          .single()
        if (insErr) throw insErr
        setQuotes((prev) => [(data as QuoteItem) || draftItem, ...prev])
        showToast('Christian quote published to library.', 'success')
      } else {
        setQuotes((prev) => [draftItem, ...prev])
        showToast('Added to current quote list.', 'info')
      }
      setQuoteText('')
      setAuthor('')
      setSource('')
    } catch (err) {
      showToast(
        getSupabaseErrorMessage(err, 'Could not save quote. Please check your connection or permissions.'),
        'error'
      )
    } finally {
      setSubmitting(false)
    }
  }

  const turnIntoSlide = async (q: QuoteItem) => {
    const slide = createDefaultSlide(
      q.author,
      `“${q.quote_text}”`,
      `${q.author}${q.source ? ` — ${q.source}` : ''}`
    )
    slide.layers[0].textStyle = createDefaultTextStyle({
      fontFamily: 'Cormorant Garamond',
      fontSize: 66,
      italic: true,
    })
    const deck: PresentationDeck = {
      id: crypto.randomUUID(),
      title: `Quote — ${q.author}`,
      contentCategory: 'christian_quotation',
      aspectRatio: '16:9',
      width: 1920,
      height: 1080,
      unit: 'px',
      headerFooter: {},
      slides: [slide],
      updatedAt: new Date().toISOString(),
    }
    await persistDeck(deck, user?.id)
    navigate(`/studio?deck=${deck.id}`)
  }

  const categories = ['All', ...Array.from(new Set(quotes.map((q) => q.category).filter(Boolean)))]

  const filtered = quotes
    .filter((q) => {
      if (catFilter !== 'All' && q.category !== catFilter) return false
      const s = search.toLowerCase().trim()
      if (!s) return true
      return (
        q.quote_text.toLowerCase().includes(s) ||
        q.author.toLowerCase().includes(s) ||
        q.category.toLowerCase().includes(s)
      )
    })
    .sort((a, b) => {
      if (sortMode === 'alpha') return a.quote_text.localeCompare(b.quote_text)
      if (sortMode === 'author') return a.author.localeCompare(b.author)
      return 0
    })

  return (
    <div className="max-w-5xl mx-auto space-y-6">
      <div>
        <h1 className="text-2xl font-bold flex items-center gap-2">
          <Quote className="h-6 w-6 text-[#8B5CF6]" />
          Christian Quotation Library
        </h1>
        <p className="text-xs sm:text-sm text-[var(--lc-text-muted)]">
          Verified historical Christian quotes and church-contributed reflections ready to turn into presentation slides.
        </p>
      </div>

      <div className="lc-card p-3 grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
        <div className="sm:col-span-1">
          <SearchAutocomplete
            value={search}
            onChange={setSearch}
            placeholder="Search quotes, authors..."
            ariaLabel="Search quotations or authors"
            suggestions={quotes.slice(0, 60).map((q): SearchSuggestionItem => ({
              id: q.id,
              label: q.author,
              sublabel: q.quote_text.slice(0, 56),
              badge: q.category,
            }))}
            onSelectSuggestion={(item) => setSearch(item.label)}
          />
        </div>
        <select
          aria-label="Filter quotation category"
          value={catFilter}
          onChange={(e) => setCatFilter(e.target.value)}
          className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2"
        >
          {categories.map((c) => (
            <option key={c} value={c}>
              {c === 'All' ? 'All Categories' : c}
            </option>
          ))}
        </select>
        <select
          aria-label="Sort quotations"
          value={sortMode}
          onChange={(e) => setSortMode(e.target.value as 'recent' | 'alpha' | 'author')}
          className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2 font-semibold"
        >
          <option value="recent">Time: Recent First</option>
          <option value="alpha">Alphabetical: A → Z</option>
          <option value="author">Author: A → Z</option>
        </select>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <form onSubmit={handleAdd} className="lg:col-span-4 lc-card p-5 space-y-3 text-xs h-fit">
          <h2 className="font-bold text-sm">Add Verified Quotation</h2>
          <AutoResizeTextarea
            minRows={4}
            required
            value={quoteText}
            onChange={(e) => setQuoteText(e.target.value)}
            placeholder="Quote text..."
            className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] p-3 text-sm"
          />
          <input
            required
            value={author}
            onChange={(e) => setAuthor(e.target.value)}
            placeholder="Author (exact attribution)"
            className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2"
          />
          <input
            value={source}
            onChange={(e) => setSource(e.target.value)}
            placeholder="Book / Sermon / Year (optional)"
            className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2"
          />
          <select
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2"
          >
            <option>Faith & Grace</option>
            <option>Prayer & Adoration</option>
            <option>Worship & Music</option>
            <option>Ministry & Service</option>
            <option>Love & Discipleship</option>
          </select>
          <button
            type="submit"
            disabled={submitting}
            className="w-full inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#7041A5] text-white py-2.5 font-semibold disabled:opacity-50"
          >
            <Plus className="h-4 w-4" /> {submitting ? 'Adding...' : 'Add Quote'}
          </button>
        </form>

        <div className="lg:col-span-8 space-y-3">
          {loading ? (
            <LoadingState label="Loading quotations..." />
          ) : filtered.length === 0 ? (
            <EmptyState
              title="No quotations matched"
              description="Clear the search filter or add a verified Christian quotation to build your collection."
            />
          ) : (
            filtered.map((q) => (
              <div key={q.id} className="lc-card lc-hover-card p-5 space-y-3">
                <span className="inline-block rounded-lg bg-[#7041A5]/20 text-[#C4A5FF] px-2.5 py-0.5 text-[11px] font-semibold">
                  {q.category}
                </span>
                <blockquote className="text-base sm:text-lg font-serif italic leading-relaxed">
                  “{q.quote_text}”
                </blockquote>
                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[var(--lc-border)] text-xs">
                  <span className="text-[var(--lc-text-muted)]">
                    <strong>{q.author}</strong>
                    {q.source ? ` • ${q.source}` : ''}
                  </span>
                  <div className="flex items-center gap-2">
                    {/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(q.id) &&
                    user &&
                    !isSuspended &&
                    (q.created_by === user.id || isPlatformAdmin) ? (
                      <button
                        type="button"
                        onClick={async () => {
                          const reason = window.prompt(
                            `Enter reason to request permanent deletion of quote by "${q.author}" (min 5 characters):`
                          )
                          if (!reason) return
                          const res = await submitDeletionRequest({
                            resourceType: 'quote',
                            resourceId: q.id,
                            reason,
                          })
                          showToast(
                            res.error || 'Permanent deletion request submitted for Owner/Superadmin review.',
                            res.error ? 'error' : 'success'
                          )
                        }}
                        title="Submit a governed permanent deletion request"
                        className="inline-flex items-center gap-1 rounded-xl border border-[var(--lc-border)] hover:border-amber-400 px-3 py-1.5 font-semibold"
                      >
                        <Trash2 className="h-3.5 w-3.5 text-amber-300" />
                        Request Delete
                      </button>
                    ) : null}
                    <button
                      type="button"
                      onClick={() => setOpenCommentsId((cur) => (cur === q.id ? null : q.id))}
                      className="inline-flex items-center gap-1 rounded-xl border border-[var(--lc-border)] hover:border-[#8B5CF6] px-3 py-1.5 font-semibold"
                    >
                      <MessageSquare className="h-3.5 w-3.5 text-[#C4A5FF]" />
                      Comments
                    </button>
                    <button
                      type="button"
                      onClick={() => turnIntoSlide(q)}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#7041A5] to-[#8B5CF6] text-white px-3.5 py-1.5 font-semibold"
                    >
                      <Presentation className="h-3.5 w-3.5" />
                      Turn into Slide
                    </button>
                  </div>
                </div>
                {openCommentsId === q.id ? (
                  <div className="pt-3 border-t border-[var(--lc-border)]">
                    <CommentsSection
                      resourceType="quote"
                      resourceId={q.id}
                      resourceTitle={q.author}
                      compact
                    />
                  </div>
                ) : null}
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  )
}
