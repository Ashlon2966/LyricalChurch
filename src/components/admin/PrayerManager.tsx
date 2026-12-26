import { useCallback, useEffect, useState, type FormEvent } from 'react'
import {
  ArrowDown,
  ArrowUp,
  Check,
  Edit3,
  FolderPlus,
  HeartHandshake,
  Loader2,
  Plus,
  Sparkles,
  Trash2,
  Video,
  X,
} from 'lucide-react'
import type { PrayerCategory, PrayerItem, PrayerSuggestion } from '../../data/seedPrayers'
import { AutoResizeTextarea } from '../ui/AutoResizeTextarea'
import {
  adminDeletePrayer,
  adminDeletePrayerCategory,
  adminModeratePrayerSuggestion,
  adminReorderPrayerCategories,
  adminReorderPrayers,
  adminUpsertPrayer,
  adminUpsertPrayerCategory,
  fetchPrayerCatalog,
  fetchPrayerSuggestions,
} from '../../services/prayerStore'
import {
  adminModerateTestimony,
  fetchAdminTestimoniesQueue,
  type TestimonyRecord,
} from '../../services/testimonyStore'

export function PrayerManager({
  actorId,
  isSuperAdmin,
  onToast,
}: {
  actorId: string
  isSuperAdmin: boolean
  onToast: (msg: string, kind?: 'success' | 'error' | 'info') => void
}) {
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [categories, setCategories] = useState<PrayerCategory[]>([])
  const [prayers, setPrayers] = useState<PrayerItem[]>([])
  const [suggestions, setSuggestions] = useState<PrayerSuggestion[]>([])
  const [testimonies, setTestimonies] = useState<TestimonyRecord[]>([])

  // Category Form
  const [editingCatId, setEditingCatId] = useState<string | null>(null)
  const [catName, setCatName] = useState('')
  const [catDesc, setCatDesc] = useState('')
  const [catColor, setCatColor] = useState('#8B5CF6')

  // Prayer Form
  const [editingPrayerId, setEditingPrayerId] = useState<string | null>(null)
  const [prayerTitle, setPrayerTitle] = useState('')
  const [prayerSubtitle, setPrayerSubtitle] = useState('')
  const [prayerCatId, setPrayerCatId] = useState('')
  const [prayerLanguage, setPrayerLanguage] = useState('English')
  const [prayerScripture, setPrayerScripture] = useState('')
  const [prayerAttribution, setPrayerAttribution] = useState('LyricalChurch Liturgy')
  const [prayerTags, setPrayerTags] = useState('')
  const [prayerBody, setPrayerBody] = useState('')
  const [prayerFeatured, setPrayerFeatured] = useState(false)
  const [prayerPublished, setPrayerPublished] = useState(true)

  const [reviewNotes, setReviewNotes] = useState<Record<string, string>>({})

  const loadAll = useCallback(async () => {
    setLoading(true)
    try {
      const [catalog, sugList, testList] = await Promise.all([
        fetchPrayerCatalog(true),
        fetchPrayerSuggestions(true),
        fetchAdminTestimoniesQueue(),
      ])
      setCategories(catalog.categories)
      setPrayers(catalog.prayers)
      setSuggestions(sugList)
      setTestimonies(testList)
      setPrayerCatId((prev) => prev || catalog.categories[0]?.id || '')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadAll()
  }, [loadAll])

  if (!isSuperAdmin) {
    return (
      <div className="lc-card p-6 text-xs text-[var(--lc-text-muted)]">
        Prayer catalog management is restricted to the permanent Owner and active Superadmins.
      </div>
    )
  }

  const resetCategoryForm = () => {
    setEditingCatId(null)
    setCatName('')
    setCatDesc('')
    setCatColor('#8B5CF6')
  }

  const resetPrayerForm = () => {
    setEditingPrayerId(null)
    setPrayerTitle('')
    setPrayerSubtitle('')
    setPrayerScripture('')
    setPrayerAttribution('LyricalChurch Liturgy')
    setPrayerTags('')
    setPrayerBody('')
    setPrayerFeatured(false)
    setPrayerPublished(true)
  }

  const handleSaveCategory = async (e: FormEvent) => {
    e.preventDefault()
    if (!catName.trim()) return
    setBusy(true)
    try {
      const res = await adminUpsertPrayerCategory(
        {
          id: editingCatId || undefined,
          name: catName.trim(),
          description: catDesc.trim(),
          color_hex: catColor,
        },
        actorId
      )
      if (res.error) {
        onToast(res.error, 'error')
      } else {
        onToast(editingCatId ? 'Prayer category updated.' : 'Prayer category created.', 'success')
        resetCategoryForm()
        await loadAll()
      }
    } finally {
      setBusy(false)
    }
  }

  const handleMoveCategory = async (idx: number, dir: -1 | 1) => {
    const swap = idx + dir
    if (swap < 0 || swap >= categories.length) return
    const next = [...categories]
    const tmp = next[idx]
    next[idx] = next[swap]
    next[swap] = tmp
    setCategories(next)
    const res = await adminReorderPrayerCategories(next)
    if (res.error) onToast(res.error, 'error')
    else onToast('Category order updated.', 'success')
  }

  const handleSavePrayer = async (e: FormEvent) => {
    e.preventDefault()
    if (!prayerTitle.trim() || !prayerBody.trim()) return
    setBusy(true)
    try {
      const res = await adminUpsertPrayer(
        {
          id: editingPrayerId || undefined,
          category_id: prayerCatId || null,
          title: prayerTitle.trim(),
          subtitle: prayerSubtitle.trim(),
          body: prayerBody.trim(),
          scripture_ref: prayerScripture.trim(),
          author_attribution: prayerAttribution.trim() || 'LyricalChurch Liturgy',
          language: prayerLanguage.trim() || 'English',
          tags: prayerTags.split(',').map((t) => t.trim()).filter(Boolean),
          is_featured: prayerFeatured,
          is_published: prayerPublished,
        },
        actorId
      )
      if (res.error) {
        onToast(res.error, 'error')
      } else {
        onToast(editingPrayerId ? 'Prayer updated.' : 'Prayer published to library.', 'success')
        resetPrayerForm()
        await loadAll()
      }
    } finally {
      setBusy(false)
    }
  }

  const handleMovePrayer = async (idx: number, dir: -1 | 1) => {
    const swap = idx + dir
    if (swap < 0 || swap >= prayers.length) return
    const next = [...prayers]
    const tmp = next[idx]
    next[idx] = next[swap]
    next[swap] = tmp
    setPrayers(next)
    const res = await adminReorderPrayers(next)
    if (res.error) onToast(res.error, 'error')
    else onToast('Prayer order saved.', 'success')
  }

  if (loading) {
    return (
      <div className="lc-card p-6 flex items-center gap-2 text-xs text-[var(--lc-text-muted)]">
        <Loader2 className="h-4 w-4 animate-spin text-[#8B5CF6]" /> Loading Prayer Management...
      </div>
    )
  }

  const pendingSuggestions = suggestions.filter((s) => s.status === 'pending')
  const pendingTestimonies = testimonies.filter((t) => t.moderation_status === 'pending')

  return (
    <div className="space-y-6 text-xs">
      {/* Categories CRUD + Reordering */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <form onSubmit={handleSaveCategory} className="lg:col-span-4 lc-card p-5 space-y-3 h-fit">
          <div className="flex items-center justify-between">
            <h2 className="font-bold text-sm flex items-center gap-2">
              <FolderPlus className="h-4 w-4 text-[#C4A5FF]" />
              {editingCatId ? 'Edit Category' : 'Add Prayer Category'}
            </h2>
            {editingCatId ? (
              <button type="button" onClick={resetCategoryForm} className="text-[var(--lc-text-muted)] hover:text-white">
                <X className="h-4 w-4" />
              </button>
            ) : null}
          </div>
          <input
            required
            value={catName}
            onChange={(e) => setCatName(e.target.value)}
            placeholder="Category name (e.g. Thanksgiving)"
            className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2"
          />
          <AutoResizeTextarea
            minRows={2}
            value={catDesc}
            onChange={(e) => setCatDesc(e.target.value)}
            placeholder="Short description..."
            className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] p-2.5"
          />
          <label className="flex items-center justify-between">
            <span className="text-[var(--lc-text-muted)]">Accent Color</span>
            <input type="color" value={catColor} onChange={(e) => setCatColor(e.target.value)} className="h-8 w-12 bg-transparent cursor-pointer" />
          </label>
          <button
            type="submit"
            disabled={busy}
            className="w-full rounded-xl bg-gradient-to-r from-[#7041A5] to-[#8B5CF6] text-white py-2 font-semibold"
          >
            {editingCatId ? 'Update Category' : 'Create Category'}
          </button>
        </form>

        <div className="lg:col-span-8 lc-card p-5 space-y-3">
          <h2 className="font-bold text-sm">Prayer Categories ({categories.length})</h2>
          <div className="space-y-2">
            {categories.map((cat, idx) => (
              <div
                key={cat.id}
                className="flex items-center justify-between gap-3 rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2.5"
              >
                <div className="min-w-0 flex items-center gap-2.5">
                  <span className="h-3 w-3 rounded-full shrink-0" style={{ backgroundColor: cat.color_hex }} />
                  <div className="min-w-0">
                    <p className="font-semibold truncate">{cat.name}</p>
                    <p className="text-[11px] text-[var(--lc-text-muted)] truncate">{cat.description}</p>
                  </div>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    disabled={idx === 0}
                    onClick={() => void handleMoveCategory(idx, -1)}
                    title="Move up"
                    className="p-1.5 rounded-lg border border-[var(--lc-border)] disabled:opacity-35"
                  >
                    <ArrowUp className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    disabled={idx === categories.length - 1}
                    onClick={() => void handleMoveCategory(idx, 1)}
                    title="Move down"
                    className="p-1.5 rounded-lg border border-[var(--lc-border)] disabled:opacity-35"
                  >
                    <ArrowDown className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setEditingCatId(cat.id)
                      setCatName(cat.name)
                      setCatDesc(cat.description)
                      setCatColor(cat.color_hex)
                    }}
                    title="Edit category"
                    className="p-1.5 rounded-lg border border-[var(--lc-border)] hover:border-[#8B5CF6]"
                  >
                    <Edit3 className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      const res = await adminDeletePrayerCategory(cat.id)
                      if (res.error) onToast(res.error, 'error')
                      else {
                        onToast('Category deleted.', 'info')
                        await loadAll()
                      }
                    }}
                    title="Delete category"
                    className="p-1.5 rounded-lg border border-red-500/35 text-red-300 hover:bg-red-500/15"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Prayers CRUD + Reordering */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <form onSubmit={handleSavePrayer} className="lg:col-span-5 lc-card p-5 space-y-3 h-fit">
          <div className="flex items-center justify-between">
            <h2 className="font-bold text-sm flex items-center gap-2">
              <Plus className="h-4 w-4 text-[#C4A5FF]" />
              {editingPrayerId ? 'Edit Prayer' : 'Add Public Prayer'}
            </h2>
            {editingPrayerId ? (
              <button type="button" onClick={resetPrayerForm} className="text-[var(--lc-text-muted)] hover:text-white">
                <X className="h-4 w-4" />
              </button>
            ) : null}
          </div>
          <input
            required
            value={prayerTitle}
            onChange={(e) => setPrayerTitle(e.target.value)}
            placeholder="Prayer title"
            className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2"
          />
          <input
            value={prayerSubtitle}
            onChange={(e) => setPrayerSubtitle(e.target.value)}
            placeholder="Subtitle or liturgy context"
            className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2"
          />
          <div className="grid grid-cols-2 gap-2">
            <select
              value={prayerCatId}
              onChange={(e) => setPrayerCatId(e.target.value)}
              className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2"
            >
              <option value="">Uncategorized</option>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
            <input
              value={prayerLanguage}
              onChange={(e) => setPrayerLanguage(e.target.value)}
              placeholder="Language (English/Konkani/Hindi)"
              className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2"
            />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <input
              value={prayerScripture}
              onChange={(e) => setPrayerScripture(e.target.value)}
              placeholder="Scripture Ref (e.g. Psalm 23)"
              className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2"
            />
            <input
              value={prayerAttribution}
              onChange={(e) => setPrayerAttribution(e.target.value)}
              placeholder="Attribution"
              className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2"
            />
          </div>
          <input
            value={prayerTags}
            onChange={(e) => setPrayerTags(e.target.value)}
            placeholder="Tags (comma-separated)"
            className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2"
          />
          <AutoResizeTextarea
            required
            minRows={6}
            value={prayerBody}
            onChange={(e) => setPrayerBody(e.target.value)}
            placeholder="Full prayer text (separate stanzas with blank lines for natural voice pauses)..."
            className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] p-3"
          />
          <div className="flex flex-wrap gap-4">
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={prayerFeatured}
                onChange={(e) => setPrayerFeatured(e.target.checked)}
                className="accent-[#8B5CF6]"
              />
              <span>Featured prayer</span>
            </label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={prayerPublished}
                onChange={(e) => setPrayerPublished(e.target.checked)}
                className="accent-[#8B5CF6]"
              />
              <span>Published publicly</span>
            </label>
          </div>
          <button
            type="submit"
            disabled={busy}
            className="w-full rounded-xl bg-gradient-to-r from-[#7041A5] to-[#8B5CF6] text-white py-2.5 font-semibold"
          >
            {editingPrayerId ? 'Save Prayer Changes' : 'Save Prayer'}
          </button>
        </form>

        <div className="lg:col-span-7 lc-card p-5 space-y-3">
          <h2 className="font-bold text-sm">Manage Prayers ({prayers.length})</h2>
          <div className="space-y-2 max-h-[540px] overflow-y-auto pr-1">
            {prayers.map((p, idx) => (
              <div
                key={p.id}
                className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] p-3"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <p className="font-semibold truncate">{p.title}</p>
                    {p.is_featured ? (
                      <span className="rounded bg-[#7041A5]/30 text-[#C4A5FF] px-1.5 py-0.5 text-[10px]">Featured</span>
                    ) : null}
                    {!p.is_published ? (
                      <span className="rounded bg-zinc-700 text-zinc-300 px-1.5 py-0.5 text-[10px]">Hidden</span>
                    ) : null}
                  </div>
                  <p className="text-[11px] text-[var(--lc-text-muted)] truncate">
                    {categories.find((c) => c.id === p.category_id)?.name || 'General'} • {p.language}{' '}
                    {p.scripture_ref ? `• ${p.scripture_ref}` : ''}
                  </p>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    disabled={idx === 0}
                    onClick={() => void handleMovePrayer(idx, -1)}
                    aria-label="Move prayer up"
                    title="Move prayer up"
                    className="p-1.5 rounded-lg border border-[var(--lc-border)] disabled:opacity-35"
                  >
                    <ArrowUp className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    disabled={idx === prayers.length - 1}
                    onClick={() => void handleMovePrayer(idx, 1)}
                    aria-label="Move prayer down"
                    title="Move prayer down"
                    className="p-1.5 rounded-lg border border-[var(--lc-border)] disabled:opacity-35"
                  >
                    <ArrowDown className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    aria-label={`Edit ${p.title}`}
                    title="Edit prayer"
                    onClick={() => {
                      setEditingPrayerId(p.id)
                      setPrayerTitle(p.title)
                      setPrayerSubtitle(p.subtitle)
                      setPrayerCatId(p.category_id || '')
                      setPrayerLanguage(p.language)
                      setPrayerScripture(p.scripture_ref)
                      setPrayerAttribution(p.author_attribution)
                      setPrayerTags((p.tags || []).join(', '))
                      setPrayerBody(p.body)
                      setPrayerFeatured(p.is_featured)
                      setPrayerPublished(p.is_published)
                    }}
                    className="p-1.5 rounded-lg border border-[var(--lc-border)] hover:border-[#8B5CF6]"
                  >
                    <Edit3 className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    aria-label={`Delete ${p.title}`}
                    title="Delete prayer"
                    onClick={async () => {
                      const res = await adminDeletePrayer(p.id)
                      if (res.error) onToast(res.error, 'error')
                      else {
                        onToast('Prayer removed.', 'info')
                        await loadAll()
                      }
                    }}
                    className="p-1.5 rounded-lg border border-red-500/35 text-red-300 hover:bg-red-500/15"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Prayer Suggestions Review Queue */}
      <div className="lc-card p-5 space-y-3">
        <h2 className="font-bold text-sm flex items-center gap-2">
          <Sparkles className="h-4 w-4 text-[#C4A5FF]" />
          Prayer Suggestions Moderation ({pendingSuggestions.length} pending)
        </h2>
        {pendingSuggestions.length === 0 ? (
          <p className="text-[var(--lc-text-muted)]">No pending prayer suggestions right now.</p>
        ) : (
          <div className="space-y-3">
            {pendingSuggestions.map((sug) => (
              <div key={sug.id} className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] p-4 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="font-bold text-sm">{sug.title}</h3>
                    <p className="text-[11px] text-[var(--lc-text-muted)]">
                      {sug.language} {sug.scripture_ref ? `• ${sug.scripture_ref}` : ''} • Submitted{' '}
                      {new Date(sug.created_at).toLocaleDateString()}
                    </p>
                  </div>
                </div>
                <p className="whitespace-pre-line text-zinc-200 leading-relaxed">{sug.body}</p>
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <input
                    value={reviewNotes[sug.id] || ''}
                    onChange={(e) => setReviewNotes((p) => ({ ...p, [sug.id]: e.target.value }))}
                    placeholder="Reviewer feedback / reason (optional)"
                    className="flex-1 min-w-[200px] rounded-xl border border-[var(--lc-border)] bg-[var(--lc-surface)] px-3 py-1.5"
                  />
                  <button
                    type="button"
                    onClick={async () => {
                      const res = await adminModeratePrayerSuggestion({
                        suggestion: sug,
                        decision: 'approved',
                        categoryId: sug.category_id,
                        reviewerNotes: reviewNotes[sug.id] || '',
                        actorId,
                      })
                      if (res.error) onToast(res.error, 'error')
                      else {
                        onToast('Prayer suggestion approved & published.', 'success')
                        await loadAll()
                      }
                    }}
                    className="inline-flex items-center gap-1 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white px-3 py-1.5 font-semibold"
                  >
                    <Check className="h-3.5 w-3.5" /> Approve &amp; Publish
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      const res = await adminModeratePrayerSuggestion({
                        suggestion: sug,
                        decision: 'rejected',
                        categoryId: sug.category_id,
                        reviewerNotes: reviewNotes[sug.id] || '',
                        actorId,
                      })
                      if (res.error) onToast(res.error, 'error')
                      else {
                        onToast('Prayer suggestion returned with feedback.', 'info')
                        await loadAll()
                      }
                    }}
                    className="inline-flex items-center gap-1 rounded-xl border border-red-500/40 bg-red-500/10 text-red-300 px-3 py-1.5 font-semibold"
                  >
                    <X className="h-3.5 w-3.5" /> Reject
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Testimony Moderation Queue (4.4) */}
      <div className="lc-card p-5 space-y-3">
        <h2 className="font-bold text-sm flex items-center gap-2">
          <HeartHandshake className="h-4 w-4 text-[#C4A5FF]" />
          Testimony Submissions ({pendingTestimonies.length} awaiting approval)
        </h2>
        {pendingTestimonies.length === 0 ? (
          <p className="text-[var(--lc-text-muted)]">No pending testimony submissions awaiting review.</p>
        ) : (
          <div className="space-y-3">
            {pendingTestimonies.map((t) => (
              <div key={t.id} className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] p-4 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="font-bold text-sm">{t.title}</h3>
                  {t.video_provider !== 'none' ? (
                    <span className="inline-flex items-center gap-1 rounded-full bg-[#7041A5]/25 px-2.5 py-0.5 text-[10px] text-[#C4A5FF]">
                      <Video className="h-3 w-3" /> {t.drive_file_name || 'Attached Video'}
                    </span>
                  ) : null}
                </div>
                <p className="text-zinc-200 whitespace-pre-line leading-relaxed">{t.body}</p>
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <input
                    value={reviewNotes[t.id] || ''}
                    onChange={(e) => setReviewNotes((p) => ({ ...p, [t.id]: e.target.value }))}
                    placeholder="Moderation note..."
                    className="flex-1 min-w-[200px] rounded-xl border border-[var(--lc-border)] bg-[var(--lc-surface)] px-3 py-1.5"
                  />
                  <button
                    type="button"
                    onClick={async () => {
                      const res = await adminModerateTestimony({
                        testimony: t,
                        decision: 'approved',
                        reviewerNotes: reviewNotes[t.id] || '',
                      })
                      if (res.error) onToast(res.error, 'error')
                      else {
                        onToast('Testimony approved & published.', 'success')
                        await loadAll()
                      }
                    }}
                    className="inline-flex items-center gap-1 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white px-3 py-1.5 font-semibold"
                  >
                    <Check className="h-3.5 w-3.5" /> Approve &amp; Publish
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      const res = await adminModerateTestimony({
                        testimony: t,
                        decision: 'rejected',
                        reviewerNotes: reviewNotes[t.id] || '',
                      })
                      if (res.error) onToast(res.error, 'error')
                      else {
                        onToast('Testimony returned to draft.', 'info')
                        await loadAll()
                      }
                    }}
                    className="inline-flex items-center gap-1 rounded-xl border border-red-500/40 bg-red-500/10 text-red-300 px-3 py-1.5 font-semibold"
                  >
                    <X className="h-3.5 w-3.5" /> Reject
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
