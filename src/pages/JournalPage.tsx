import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { BookHeart, Lock, Plus, Search, Share2, Trash2 } from 'lucide-react'
import { EmptyState, LoadingState } from '../components/ui/StateViews'
import { useAuth } from '../contexts/AuthContext'
import { useToast } from '../contexts/ToastContext'
import { validateRequiredText } from '../lib/formValidation'
import { supabase } from '../lib/supabase'
import { formatSaveOutcomeMessage, isQuotaExceededError } from '../lib/toastMessages'
import { getBibleLocalKV, getSyncQueueForUser, setBibleLocalKV } from '../services/localCache'
import { appSyncCoordinator } from '../services/syncEngine'

interface JournalEntry {
  id: string
  title: string
  body: string
  entryType: 'reflection' | 'prayer' | 'sermon_note' | 'study'
  scriptureRef: string
  tags: string[]
  isPrivate: boolean
  createdAt: string
  remoteUpdatedAt?: string | null
}

export function JournalPage() {
  const { user } = useAuth()
  const { showToast } = useToast()
  const [entries, setEntries] = useState<JournalEntry[]>([])
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [search, setSearch] = useState('')
  const [filterType, setFilterType] = useState('All')

  const [title, setTitle] = useState('')
  const [body, setBody] = useState('')
  const [entryType, setEntryType] = useState<JournalEntry['entryType']>('reflection')
  const [scriptureRef, setScriptureRef] = useState('')
  const [tagsInput, setTagsInput] = useState('')
  const [isPrivate, setIsPrivate] = useState(true)

  const loadEntries = useCallback(async () => {
    if (!user) {
      setLoading(false)
      return
    }
    setLoading(true)
    const cached = (await getBibleLocalKV<JournalEntry[]>(`journal:${user.id}`)) ?? []
    if (cached.length > 0) setEntries(cached)

    if (supabase && typeof navigator !== 'undefined' && navigator.onLine) {
      try {
        const [{ data }, pendingOps] = await Promise.all([
          supabase
            .from('bible_journal_entries')
            .select('*')
            .eq('user_id', user.id)
            .order('created_at', { ascending: false }),
          getSyncQueueForUser(user.id),
        ])
        if (data) {
          const remoteMap = new Map<string, JournalEntry>()
          for (const r of data) {
            remoteMap.set(r.id as string, {
              id: r.id as string,
              title: r.title as string,
              body: r.body as string,
              entryType: (r.entry_type as JournalEntry['entryType']) || 'reflection',
              scriptureRef: '',
              tags: (r.tags as string[]) || [],
              isPrivate: Boolean(r.is_private),
              createdAt: r.created_at as string,
              remoteUpdatedAt: (r.updated_at as string) || null,
            })
          }
          const localMap = new Map(cached.map((c) => [c.id, c]))
          for (const op of pendingOps) {
            if (op.entityType === 'journal_entry') {
              if (op.operationType === 'delete') remoteMap.delete(op.recordId)
              else {
                const localItem = localMap.get(op.recordId)
                if (localItem) remoteMap.set(op.recordId, localItem)
              }
            }
          }
          const merged = Array.from(remoteMap.values()).sort((a, b) => b.createdAt.localeCompare(a.createdAt))
          setEntries(merged)
          await setBibleLocalKV(`journal:${user.id}`, merged)
        }
      } catch {
        // Fallback to local IndexedDB cache
      }
    }
    setLoading(false)
  }, [user])

  useEffect(() => {
    void loadEntries()
  }, [loadEntries])

  const handleAdd = async (e: FormEvent) => {
    e.preventDefault()
    if (!user || saving) return
    const titleCheck = validateRequiredText(title, 'Entry title', { minLength: 1, maxLength: 160 })
    if (!titleCheck.ok) {
      showToast(titleCheck.error || 'Please enter a journal title.', 'error')
      return
    }
    setSaving(true)
    try {
      const item: JournalEntry = {
        id: crypto.randomUUID(),
        title: titleCheck.value,
        body: body.trim(),
        entryType,
        scriptureRef: scriptureRef.trim(),
        tags: tagsInput
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean),
        isPrivate,
        createdAt: new Date().toISOString(),
        remoteUpdatedAt: null,
      }
      const next = [item, ...entries]
      const cacheRes = await setBibleLocalKV(`journal:${user.id}`, next)
      if (!cacheRes.ok) {
        const outcome = formatSaveOutcomeMessage({
          savedLocally: false,
          localError: cacheRes.error || (isQuotaExceededError(cacheRes.error) ? 'QuotaExceededError' : null),
          itemLabel: 'Journal entry',
        })
        showToast(outcome.text, 'error')
        return
      }
      setEntries(next)

      const syncRes = await appSyncCoordinator.enqueueOperation({
        userId: user.id,
        entityType: 'journal_entry',
        recordId: item.id,
        operationType: 'upsert',
        baseUpdatedAt: null,
        payload: {
          title: item.title,
          body: item.scriptureRef ? `[${item.scriptureRef}]\n\n${item.body}` : item.body,
          entryType: item.entryType,
          tags: item.tags,
          isPrivate: item.isPrivate,
        },
      })

      const outcome = formatSaveOutcomeMessage({
        savedLocally: true,
        syncedToCloud: syncRes.syncedImmediately,
        queued: !syncRes.syncedImmediately && !syncRes.conflict,
        conflict: syncRes.conflict,
        itemLabel: 'Journal entry',
      })
      showToast(outcome.text, outcome.tone)

      setTitle('')
      setBody('')
      setScriptureRef('')
      setTagsInput('')
    } finally {
      setSaving(false)
    }
  }

  const handleDelete = async (id: string) => {
    if (!user) return
    const existing = entries.find((e) => e.id === id)
    const next = entries.filter((e) => e.id !== id)
    const cacheRes = await setBibleLocalKV(`journal:${user.id}`, next)
    if (!cacheRes.ok) {
      showToast(cacheRes.error || 'Could not update local journal storage.', 'error')
      return
    }
    setEntries(next)
    const syncRes = await appSyncCoordinator.enqueueOperation({
      userId: user.id,
      entityType: 'journal_entry',
      recordId: id,
      operationType: 'delete',
      baseUpdatedAt: existing?.remoteUpdatedAt ?? null,
      payload: {},
    })
    const outcome = formatSaveOutcomeMessage({
      savedLocally: true,
      syncedToCloud: syncRes.syncedImmediately,
      queued: !syncRes.syncedImmediately && !syncRes.conflict,
      conflict: syncRes.conflict,
      itemLabel: 'Journal entry',
    })
    showToast(outcome.text, outcome.tone)
  }

  const filtered = useMemo(() => {
    const q = search.toLowerCase().trim()
    return entries.filter((e) => {
      if (filterType !== 'All' && e.entryType !== filterType) return false
      if (!q) return true
      return (
        e.title.toLowerCase().includes(q) ||
        e.body.toLowerCase().includes(q) ||
        e.tags.join(' ').toLowerCase().includes(q)
      )
    })
  }, [entries, search, filterType])

  if (!user) {
    return (
      <EmptyState
        icon={<BookHeart className="h-6 w-6" />}
        title="Sign in to open My Journal"
        description="Your spiritual reflections, prayer notes, and Bible study records remain strictly private to your account unless you explicitly choose to share."
        action={
          <Link to="/auth" className="rounded-xl bg-[#7041A5] text-white px-5 py-2.5 text-xs font-semibold">
            Sign In / Create Account
          </Link>
        }
      />
    )
  }

  return (
    <div className="max-w-5xl mx-auto space-y-6">
      <div>
        <h1 className="text-2xl font-bold flex items-center gap-2">
          <BookHeart className="h-6 w-6 text-[#8B5CF6]" />
          My Personal Bible Journal
        </h1>
        <p className="text-xs sm:text-sm text-[var(--lc-text-muted)]">
          Private-by-default scripture reflections, prayer notes, sermon notes, and personal study records.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <form onSubmit={handleAdd} className="lg:col-span-5 lc-card p-5 space-y-3 text-xs h-fit">
          <h2 className="font-bold text-sm">New Journal Entry</h2>
          <input
            required
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Title (e.g. Morning Meditation on Psalm 23)"
            className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2 text-sm"
          />
          <div className="grid grid-cols-2 gap-2">
            <select
              value={entryType}
              onChange={(e) => setEntryType(e.target.value as JournalEntry['entryType'])}
              className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2"
            >
              <option value="reflection">Scripture Reflection</option>
              <option value="prayer">Prayer Note</option>
              <option value="sermon_note">Sermon Note</option>
              <option value="study">Bible Study</option>
            </select>
            <input
              value={scriptureRef}
              onChange={(e) => setScriptureRef(e.target.value)}
              placeholder="Verse (e.g. Psalm 23:1)"
              className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2"
            />
          </div>
          <textarea
            rows={6}
            required
            value={body}
            onChange={(e) => setBody(e.target.value)}
            placeholder="Write your reflections, prayers, or sermon takeaways..."
            className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] p-3 text-sm"
          />
          <input
            value={tagsInput}
            onChange={(e) => setTagsInput(e.target.value)}
            placeholder="Tags (comma-separated, e.g. grace, healing, youth)"
            className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2"
          />
          <label className="flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={isPrivate}
              onChange={(e) => setIsPrivate(e.target.checked)}
              className="accent-[#7041A5]"
            />
            <Lock className="h-3.5 w-3.5 text-[#C4A5FF]" />
            <span>Keep strictly private to my account</span>
          </label>
          <button
            type="submit"
            disabled={saving}
            className="w-full inline-flex items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-[#7041A5] to-[#8B5CF6] text-white py-2.5 font-semibold disabled:opacity-50"
          >
            <Plus className="h-4 w-4" /> {saving ? 'Saving...' : 'Save Journal Entry'}
          </button>
        </form>

        <div className="lg:col-span-7 space-y-4">
          <div className="lc-card p-3 flex flex-wrap gap-2 text-xs">
            <div className="relative flex-1 min-w-[180px]">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[var(--lc-text-muted)]" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search reflections, prayers, tags..."
                className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] pl-8 pr-3 py-2"
              />
            </div>
            <select
              value={filterType}
              onChange={(e) => setFilterType(e.target.value)}
              className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2"
            >
              <option value="All">All Types</option>
              <option value="reflection">Reflections</option>
              <option value="prayer">Prayers</option>
              <option value="sermon_note">Sermon Notes</option>
              <option value="study">Bible Study</option>
            </select>
          </div>

          {loading ? (
            <LoadingState label="Loading your private journal..." />
          ) : filtered.length === 0 ? (
            <EmptyState
              icon={<BookHeart className="h-6 w-6" />}
              title="No journal entries yet"
              description="Write your first private prayer note or scripture reflection using the form."
            />
          ) : (
            <div className="space-y-3">
              {filtered.map((entry) => (
                <article key={entry.id} className="lc-card p-5 space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2 text-[11px] text-[#C4A5FF] font-semibold">
                        <span className="uppercase">{entry.entryType.replace('_', ' ')}</span>
                        {entry.scriptureRef ? <span>• {entry.scriptureRef}</span> : null}
                        {entry.isPrivate ? (
                          <span className="inline-flex items-center gap-1 text-emerald-400">
                            <Lock className="h-3 w-3" /> Private
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-sky-400">
                            <Share2 className="h-3 w-3" /> Shared
                          </span>
                        )}
                      </div>
                      <h3 className="font-bold text-base mt-0.5">{entry.title}</h3>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleDelete(entry.id)}
                      className="p-1.5 text-red-400 hover:bg-red-500/15 rounded-lg"
                      title="Delete entry"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                  <p className="text-sm text-[var(--lc-text-muted)] whitespace-pre-line leading-relaxed">
                    {entry.body}
                  </p>
                  {entry.tags.length > 0 ? (
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      {entry.tags.map((t) => (
                        <span key={t} className="rounded-md bg-[#7041A5]/15 px-2 py-0.5 text-[10px] text-[#C4A5FF]">
                          #{t}
                        </span>
                      ))}
                    </div>
                  ) : null}
                </article>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
