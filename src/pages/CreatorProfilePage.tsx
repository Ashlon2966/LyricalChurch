import { useEffect, useMemo, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import {
  Calendar,
  Church,
  Globe2,
  Heart,
  LayoutTemplate,
  Mail,
  Music2,
  Presentation,
  Quote,
  Sparkles,
  UserX,
} from 'lucide-react'
import { BibleProgressSection } from '../components/bible/BibleProgressSection'
import { ContactCreatorModal } from '../components/community/ContactCreatorModal'
import { EngagementBar } from '../components/community/EngagementBar'
import { SongCard } from '../components/songs/SongCard'
import { EmptyState, LoadingState } from '../components/ui/StateViews'
import { useAuth } from '../contexts/AuthContext'
import {
  loadBibleSharePreference,
  loadOwnBibleProfileSummary,
  type BibleProfileSummary,
} from '../lib/bibleProgress'
import {
  fetchCreatorPublicContent,
  fetchCreatorStats,
  fetchPublicCreatorBibleProgress,
  fetchPublicCreatorByUsername,
  type CreatorProfileStats,
  type CreatorPublicContent,
} from '../services/communityStore'
import { DEFAULT_MINISTRIES } from '../lib/utils'
import type { PublicCreatorProfile } from '../types/database'

type ContentFilter = 'all' | 'songs' | 'templates' | 'other'

export function CreatorProfilePage() {
  const { user } = useAuth()
  const { username } = useParams<{ username: string }>()
  const [creator, setCreator] = useState<PublicCreatorProfile | null>(null)
  const [bibleProgress, setBibleProgress] = useState<BibleProfileSummary | null>(null)
  const [stats, setStats] = useState<CreatorProfileStats>({
    total_songs: 0,
    total_templates: 0,
    total_quotes: 0,
    total_likes_received: 0,
  })
  const [content, setContent] = useState<CreatorPublicContent>({
    songs: [],
    templates: [],
    quotes: [],
    presentations: [],
  })
  const [filter, setFilter] = useState<ContentFilter>('all')
  const [loading, setLoading] = useState(true)
  const [contactOpen, setContactOpen] = useState(false)
  const [toast, setToast] = useState<string | null>(null)

  useEffect(() => {
    if (!username) {
      setLoading(false)
      return
    }
    let active = true
    setLoading(true)
    fetchPublicCreatorByUsername(username)
      .then(async (prof) => {
        if (!active) return
        setCreator(prof)
        if (prof) {
          const [st, pubContent, remoteBible] = await Promise.all([
            fetchCreatorStats(prof.id),
            fetchCreatorPublicContent(prof.id),
            fetchPublicCreatorBibleProgress(prof.id),
          ])
          if (!active) return
          setStats(st)
          setContent(pubContent)
          if (remoteBible) {
            setBibleProgress(remoteBible)
          } else if (user?.id === prof.id) {
            const shared = Boolean(prof.share_bible_progress) || (await loadBibleSharePreference(user.id))
            if (shared) {
              const own = await loadOwnBibleProfileSummary(user.id)
              if (active && own) setBibleProgress({ ...own, shareOnProfile: true })
            }
          }
        }
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [username])

  const ministryLabels = useMemo(() => {
    if (!creator?.ministry_interests?.length) return []
    return creator.ministry_interests.map((val) => {
      const found = DEFAULT_MINISTRIES.find((m) => m.type === val || m.name === val)
      return found?.name || val
    })
  }, [creator?.ministry_interests])

  if (loading) return <LoadingState label="Loading public creator profile..." />

  if (!creator) {
    return (
      <EmptyState
        icon={<UserX className="h-6 w-6 text-amber-400" />}
        title="Creator profile not found or private"
        description="This creator may have set their profile to private, changed their username, or the account is unavailable."
        action={
          <Link to="/songs" className="rounded-xl bg-[#7041A5] text-white px-4 py-2 text-xs font-semibold">
            Browse Song Library
          </Link>
        }
      />
    )
  }

  const joinDate = creator.created_at ? new Date(creator.created_at).toLocaleDateString() : null
  const showSongs = filter === 'all' || filter === 'songs'
  const showTemplates = filter === 'all' || filter === 'templates'
  const showOther = filter === 'all' || filter === 'other'
  const otherCount = content.quotes.length + content.presentations.length

  return (
    <div className="max-w-5xl mx-auto space-y-6 pb-8">
      {toast ? (
        <div className="fixed bottom-20 lg:bottom-6 right-6 z-50 rounded-xl bg-[#7041A5] text-white px-4 py-2.5 text-xs font-semibold shadow-2xl">
          {toast}
        </div>
      ) : null}

      {/* Creator Header Card */}
      <div className="lc-card p-6 sm:p-8 flex flex-col md:flex-row md:items-start justify-between gap-6">
        <div className="flex flex-col sm:flex-row items-start gap-5">
          {creator.avatar_url ? (
            <img
              src={creator.avatar_url}
              alt={creator.display_name || creator.username}
              className="h-24 w-24 rounded-2xl object-cover border-2 border-[#8B5CF6]/60 shrink-0"
            />
          ) : (
            <div className="h-24 w-24 rounded-2xl bg-gradient-to-br from-[#7041A5] to-[#8B5CF6] text-white text-3xl font-bold flex items-center justify-center shrink-0">
              {(creator.display_name || creator.username || 'C')[0].toUpperCase()}
            </div>
          )}

          <div className="space-y-2">
            <div>
              <h1 className="text-2xl font-bold">{creator.display_name || creator.username}</h1>
              <p className="text-xs font-mono text-[#C4A5FF]">@{creator.username}</p>
            </div>

            <div className="flex flex-wrap items-center gap-3 text-xs text-[var(--lc-text-muted)]">
              {creator.church_name ? (
                <span className="inline-flex items-center gap-1">
                  <Church className="h-3.5 w-3.5 text-[#8B5CF6]" />
                  {creator.church_name}
                </span>
              ) : null}
              {creator.role_title ? <span>• {creator.role_title}</span> : null}
              {creator.country_region ? (
                <span className="inline-flex items-center gap-1">
                  <Globe2 className="h-3.5 w-3.5 text-[#8B5CF6]" />
                  {creator.country_region}
                </span>
              ) : null}
              {joinDate ? (
                <span className="inline-flex items-center gap-1">
                  <Calendar className="h-3.5 w-3.5 text-[#8B5CF6]" />
                  Joined {joinDate}
                </span>
              ) : null}
            </div>

            {creator.bio ? (
              <p className="text-xs sm:text-sm text-[var(--lc-text-muted)] max-w-2xl leading-relaxed pt-1">
                {creator.bio}
              </p>
            ) : null}

            {ministryLabels.length > 0 ? (
              <div className="flex flex-wrap gap-1.5 pt-1">
                {ministryLabels.map((m) => (
                  <span
                    key={m}
                    className="inline-flex items-center gap-1 rounded-lg border border-[#8B5CF6]/35 bg-[#7041A5]/15 px-2.5 py-0.5 text-[11px] font-medium text-[#C4A5FF]"
                  >
                    <Sparkles className="h-3 w-3" />
                    {m}
                  </span>
                ))}
              </div>
            ) : null}
          </div>
        </div>

        <button
          type="button"
          onClick={() => setContactOpen(true)}
          className="inline-flex items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#7041A5] to-[#8B5CF6] hover:brightness-110 text-white px-4 py-2.5 text-xs font-semibold shadow-lg transition shrink-0"
        >
          <Mail className="h-4 w-4" />
          Contact Creator
        </button>
      </div>

      {/* Contribution Stats */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="lc-card p-4">
          <p className="text-[11px] text-[var(--lc-text-muted)] inline-flex items-center gap-1">
            <Music2 className="h-3.5 w-3.5 text-[#C4A5FF]" /> Songs
          </p>
          <p className="text-2xl font-bold mt-1">{stats.total_songs}</p>
        </div>
        <div className="lc-card p-4">
          <p className="text-[11px] text-[var(--lc-text-muted)] inline-flex items-center gap-1">
            <LayoutTemplate className="h-3.5 w-3.5 text-[#C4A5FF]" /> Templates
          </p>
          <p className="text-2xl font-bold mt-1">{stats.total_templates}</p>
        </div>
        <div className="lc-card p-4">
          <p className="text-[11px] text-[var(--lc-text-muted)] inline-flex items-center gap-1">
            <Quote className="h-3.5 w-3.5 text-[#C4A5FF]" /> Other Public Items
          </p>
          <p className="text-2xl font-bold mt-1">{stats.total_quotes + content.presentations.length}</p>
        </div>
        <div className="lc-card p-4">
          <p className="text-[11px] text-[var(--lc-text-muted)] inline-flex items-center gap-1">
            <Heart className="h-3.5 w-3.5 text-pink-400" /> Likes Received
          </p>
          <p className="text-2xl font-bold mt-1">{stats.total_likes_received}</p>
        </div>
      </div>

      {/* Shared Bible Reading Progress (opt-in only) */}
      {bibleProgress ? (
        <BibleProgressSection summary={bibleProgress} isOwnProfile={user?.id === creator.id} />
      ) : null}

      {/* Filter Tabs */}
      <div className="flex flex-wrap items-center gap-2">
        {(
          [
            ['all', `All (${content.songs.length + content.templates.length + otherCount})`],
            ['songs', `Songs (${content.songs.length})`],
            ['templates', `Templates (${content.templates.length})`],
            ['other', `Other Contributions (${otherCount})`],
          ] as Array<[ContentFilter, string]>
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setFilter(key)}
            className={`rounded-xl px-4 py-2 text-xs font-semibold border transition ${
              filter === key
                ? 'bg-[#7041A5] border-[#7041A5] text-white'
                : 'border-[var(--lc-border)] bg-[var(--lc-surface)] hover:border-[#8B5CF6]'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* Public Contributions Lists */}
      {showSongs ? (
        <section className="space-y-3">
          <h2 className="text-base font-bold flex items-center gap-2">
            <Music2 className="h-4 w-4 text-[#8B5CF6]" />
            Published Songs
          </h2>
          {content.songs.length === 0 ? (
            <p className="text-xs text-[var(--lc-text-muted)]">No public songs contributed yet.</p>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {content.songs.map((song, idx) => (
                <SongCard
                  key={song.id}
                  song={song}
                  index={idx}
                  creator={creator}
                />
              ))}
            </div>
          )}
        </section>
      ) : null}

      {showTemplates ? (
        <section className="space-y-3">
          <h2 className="text-base font-bold flex items-center gap-2">
            <LayoutTemplate className="h-4 w-4 text-[#8B5CF6]" />
            Published Templates
          </h2>
          {content.templates.length === 0 ? (
            <p className="text-xs text-[var(--lc-text-muted)]">No public templates published yet.</p>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {content.templates.map((tpl) => (
                <div key={tpl.id} className="lc-card p-4 flex flex-col justify-between gap-3">
                  <div className="space-y-2">
                    <div className="flex items-center justify-between text-[11px] text-[#C4A5FF]">
                      <span>{tpl.category}</span>
                      <span>{tpl.slide_count} slides</span>
                    </div>
                    <h3 className="font-bold text-sm">{tpl.title}</h3>
                    <p className="text-xs text-[var(--lc-text-muted)]">{tpl.description}</p>
                  </div>
                  <div className="flex items-center justify-between gap-2 pt-2 border-t border-[var(--lc-border)]">
                    <EngagementBar
                      contentType="template"
                      contentId={tpl.id}
                      compact
                      onNotify={(m) => {
                        setToast(m)
                        setTimeout(() => setToast(null), 2500)
                      }}
                    />
                    <Link
                      to={`/studio?template=${tpl.id}`}
                      className="rounded-xl bg-[#7041A5] hover:bg-[#8B5CF6] text-white px-3 py-1.5 text-xs font-semibold"
                    >
                      Use Template
                    </Link>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      ) : null}

      {showOther ? (
        <section className="space-y-3">
          <h2 className="text-base font-bold flex items-center gap-2">
            <Presentation className="h-4 w-4 text-[#8B5CF6]" />
            Public Presentations & Christian Quotes
          </h2>
          {otherCount === 0 ? (
            <p className="text-xs text-[var(--lc-text-muted)]">No other public contributions yet.</p>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {content.presentations.map((pres) => (
                <div key={pres.id} className="lc-card p-4 flex items-center justify-between gap-3">
                  <div>
                    <h3 className="font-bold text-sm">{pres.title}</h3>
                    <p className="text-xs text-[var(--lc-text-muted)]">{pres.aspect_ratio} Public Deck</p>
                  </div>
                  <Link
                    to={`/present/${pres.id}`}
                    className="rounded-xl border border-[var(--lc-border)] hover:border-[#8B5CF6] px-3 py-1.5 text-xs font-semibold"
                  >
                    Present
                  </Link>
                </div>
              ))}
              {content.quotes.map((q) => (
                <div key={q.id} className="lc-card p-4 space-y-2">
                  <p className="text-sm italic">“{q.quote_text}”</p>
                  <p className="text-xs text-[#C4A5FF]">
                    — {q.author} {q.source ? `(${q.source})` : ''}
                  </p>
                </div>
              ))}
            </div>
          )}
        </section>
      ) : null}

      {contactOpen ? (
        <ContactCreatorModal
          creatorId={creator.id}
          creatorName={creator.display_name || creator.username}
          onClose={() => setContactOpen(false)}
        />
      ) : null}
    </div>
  )
}
