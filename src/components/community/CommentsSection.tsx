import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import {
  ChevronDown,
  ChevronUp,
  Flag,
  Heart,
  Loader2,
  MessageCircle,
  Send,
  Trash2,
  User,
  X,
} from 'lucide-react'
import { useAuth } from '../../contexts/AuthContext'
import { useToast } from '../../contexts/ToastContext'
import { validateRequiredText } from '../../lib/formValidation'
import { getSupabaseErrorMessage, supabase } from '../../lib/supabase'
import {
  fetchLikeSummaries,
  fetchPublicCreatorsMap,
  toggleContentLike,
} from '../../services/communityStore'
import type {
  CommentItem,
  CommentResourceType,
  LikeSummary,
  PublicCreatorProfile,
} from '../../types/database'
import { ReportContentModal } from './ReportContentModal'

import { formatRelativeTimestamp } from '../../lib/timeFormat'
export { formatRelativeTimestamp }

type CommentSortMode = 'top' | 'newest' | 'oldest'

export function CommentsSection({
  resourceType,
  resourceId,
  resourceTitle,
  compact = false,
}: {
  resourceType: CommentResourceType
  resourceId: string
  resourceTitle?: string
  compact?: boolean
}) {
  const { user, profile, isPlatformModerator, isSuspended } = useAuth()
  const { showToast } = useToast()

  const [comments, setComments] = useState<CommentItem[]>([])
  const [authors, setAuthors] = useState<Record<string, PublicCreatorProfile>>({})
  const [likesMap, setLikesMap] = useState<Record<string, LikeSummary>>({})
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [sortMode, setSortMode] = useState<CommentSortMode>('top')

  const [body, setBody] = useState('')
  const [replyTo, setReplyTo] = useState<CommentItem | null>(null)
  const [replyBody, setReplyBody] = useState('')
  const [expandedThreads, setExpandedThreads] = useState<Record<string, boolean>>({})

  const [posting, setPosting] = useState(false)
  const [likingId, setLikingId] = useState<string | null>(null)
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null)
  const [reportTarget, setReportTarget] = useState<CommentItem | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const replyInputRef = useRef<HTMLInputElement | null>(null)

  const isUuidResource = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(resourceId)

  const loadComments = useCallback(
    async (silent = false) => {
      if (!supabase || !isUuidResource || !user) {
        setComments([])
        setLoading(false)
        return
      }
      if (!silent) setLoading(true)
      setError(null)
      try {
        const { data, error: fetchErr } = await supabase
          .from('comments')
          .select('*')
          .eq('resource_type', resourceType)
          .eq('resource_id', resourceId)
          .order('created_at', { ascending: true })
        if (fetchErr) throw fetchErr
        const rows = (data ?? []) as CommentItem[]
        setComments(rows)

        const authorIds = Array.from(new Set(rows.map((r) => r.author_id).filter(Boolean)))
        const commentIds = rows.map((r) => r.id)
        const [authorProfiles, commentLikes] = await Promise.all([
          authorIds.length > 0 ? fetchPublicCreatorsMap(authorIds) : Promise.resolve({}),
          commentIds.length > 0 ? fetchLikeSummaries('comment', commentIds) : Promise.resolve({}),
        ])
        setAuthors(authorProfiles)
        setLikesMap(commentLikes)
      } catch (err) {
        setError(getSupabaseErrorMessage(err, 'Unable to load comments.'))
      } finally {
        setLoading(false)
      }
    },
    [resourceType, resourceId, isUuidResource, user]
  )

  useEffect(() => {
    void loadComments()
  }, [loadComments])

  useEffect(() => {
    if (replyTo) {
      replyInputRef.current?.focus()
    }
  }, [replyTo])

  const { topLevel, repliesByParent } = useMemo(() => {
    const tops: CommentItem[] = []
    const byParent = new Map<string, CommentItem[]>()
    for (const c of comments) {
      if (!c.parent_comment_id) {
        tops.push(c)
      } else {
        const list = byParent.get(c.parent_comment_id) ?? []
        list.push(c)
        byParent.set(c.parent_comment_id, list)
      }
    }

    tops.sort((a, b) => {
      if (sortMode === 'newest') return b.created_at.localeCompare(a.created_at)
      if (sortMode === 'oldest') return a.created_at.localeCompare(b.created_at)
      const likesDiff = (likesMap[b.id]?.like_count ?? 0) - (likesMap[a.id]?.like_count ?? 0)
      if (likesDiff !== 0) return likesDiff
      return b.created_at.localeCompare(a.created_at)
    })

    return { topLevel: tops, repliesByParent: byParent }
  }, [comments, sortMode, likesMap])

  const collectDescendants = useCallback(
    (rootId: string): CommentItem[] => {
      const queue = [...(repliesByParent.get(rootId) ?? [])]
      const ordered: CommentItem[] = []
      while (queue.length > 0) {
        const next = queue.shift()!
        ordered.push(next)
        const children = repliesByParent.get(next.id) ?? []
        if (children.length > 0) queue.unshift(...children)
      }
      return ordered
    },
    [repliesByParent]
  )

  const handleSubmit = async (e: FormEvent, parentId: string | null) => {
    e.preventDefault()
    if (!supabase || !user || isSuspended || !isUuidResource || posting) return
    const raw = parentId ? replyBody : body
    const check = validateRequiredText(raw, parentId ? 'Reply' : 'Comment', {
      minLength: 1,
      maxLength: 2000,
    })
    if (!check.ok) {
      const msg = check.error || 'Comment cannot be empty.'
      setError(msg)
      showToast(msg, 'error')
      return
    }
    setPosting(true)
    setError(null)
    try {
      const { error: insErr } = await supabase.from('comments').insert({
        resource_type: resourceType,
        resource_id: resourceId,
        author_id: user.id,
        body: check.value,
        parent_comment_id: parentId,
      })
      if (insErr) throw insErr
      if (parentId) {
        setReplyBody('')
        setExpandedThreads((prev) => ({ ...prev, [parentId]: true }))
        setReplyTo(null)
      } else {
        setBody('')
      }
      showToast(parentId ? 'Reply posted.' : 'Comment posted.', 'success')
      await loadComments(true)
    } catch (err) {
      const msg = getSupabaseErrorMessage(err, 'Could not post comment.')
      setError(msg)
      showToast(msg, 'error')
    } finally {
      setPosting(false)
    }
  }

  const handleToggleLike = async (commentId: string) => {
    if (!user) {
      showToast('Sign in to like comments.', 'info')
      return
    }
    if (isSuspended) {
      showToast('Suspended accounts cannot like comments.', 'error')
      return
    }
    if (likingId) return

    const current = likesMap[commentId] ?? { content_id: commentId, like_count: 0, liked_by_me: false }
    const optimisticLiked = !current.liked_by_me
    const optimisticCount = Math.max(0, current.like_count + (optimisticLiked ? 1 : -1))

    setLikesMap((prev) => ({
      ...prev,
      [commentId]: { content_id: commentId, like_count: optimisticCount, liked_by_me: optimisticLiked },
    }))
    setLikingId(commentId)

    try {
      const res = await toggleContentLike('comment', commentId, user.id, current.liked_by_me)
      if (res.error) {
        setLikesMap((prev) => ({ ...prev, [commentId]: current }))
        showToast(res.error, 'error')
      }
    } catch (err) {
      setLikesMap((prev) => ({ ...prev, [commentId]: current }))
      showToast(getSupabaseErrorMessage(err, 'Could not update comment like.'), 'error')
    } finally {
      setLikingId(null)
    }
  }

  const handleDelete = async (commentId: string) => {
    if (!supabase || posting) return
    setPosting(true)
    setError(null)
    try {
      const { error: delErr } = await supabase.from('comments').delete().eq('id', commentId)
      if (delErr) throw delErr
      setConfirmDeleteId(null)
      showToast('Comment deleted.', 'info')
      await loadComments(true)
    } catch (err) {
      const msg = getSupabaseErrorMessage(err, 'Could not delete comment.')
      setError(msg)
      showToast(msg, 'error')
    } finally {
      setPosting(false)
    }
  }

  const renderAvatar = (author: PublicCreatorProfile | undefined, sizeClass: string) => {
    if (author?.avatar_url) {
      return (
        <img
          src={author.avatar_url}
          alt={author.display_name || author.username || 'Member'}
          className={`${sizeClass} rounded-full object-cover ring-2 ring-[#8B5CF6]/40 shrink-0`}
        />
      )
    }
    const initial = (author?.display_name || author?.username || 'C')[0]?.toUpperCase() || 'C'
    return (
      <div
        className={`${sizeClass} rounded-full bg-gradient-to-br from-[#7041A5] to-[#8B5CF6] text-white text-[11px] font-bold flex items-center justify-center shrink-0`}
      >
        {author ? initial : <User className="h-3.5 w-3.5" />}
      </div>
    )
  }

  const renderCommentRow = (
    comment: CommentItem,
    isReply = false,
    replyTargetName?: string,
    rootThreadId?: string
  ) => {
    const author = authors[comment.author_id]
    const likeInfo = likesMap[comment.id] ?? { content_id: comment.id, like_count: 0, liked_by_me: false }
    const canDelete = Boolean(
      user && (isPlatformModerator || (comment.author_id === user.id && !isSuspended))
    )
    const displayAuthor = author?.display_name || (author?.username ? `@${author.username}` : 'Church Member')

    return (
      <div key={comment.id} className="group flex items-start gap-2.5 text-xs">
        {author?.username ? (
          <Link to={`/creator/${author.username}`} aria-label={displayAuthor}>
            {renderAvatar(author, isReply ? 'h-6 w-6' : 'h-8 w-8')}
          </Link>
        ) : (
          renderAvatar(author, isReply ? 'h-6 w-6' : 'h-8 w-8')
        )}

        <div className="flex-1 min-w-0 space-y-1">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0 leading-snug">
              {author?.username ? (
                <Link
                  to={`/creator/${author.username}`}
                  className="font-bold text-[var(--lc-text)] hover:text-[#C4A5FF] mr-1.5"
                >
                  {displayAuthor}
                </Link>
              ) : (
                <span className="font-bold text-[var(--lc-text)] mr-1.5">{displayAuthor}</span>
              )}
              <span
                className="text-[11px] text-[var(--lc-text-muted)]"
                title={new Date(comment.created_at).toLocaleString()}
              >
                {formatRelativeTimestamp(comment.created_at)}
              </span>

              <p className="mt-0.5 text-xs sm:text-[13px] text-[var(--lc-text)] whitespace-pre-wrap break-words leading-relaxed">
                {isReply && replyTargetName ? (
                  <span className="text-[#C4A5FF] font-semibold mr-1">@{replyTargetName}</span>
                ) : null}
                {comment.body}
              </p>
            </div>

            <button
              type="button"
              onClick={() => void handleToggleLike(comment.id)}
              disabled={likingId === comment.id}
              aria-pressed={likeInfo.liked_by_me}
              aria-label={likeInfo.liked_by_me ? 'Unlike comment' : 'Like comment'}
              className={`shrink-0 inline-flex items-center gap-1 rounded-full px-2 py-1 text-[11px] transition ${
                likeInfo.liked_by_me
                  ? 'text-rose-400 bg-rose-500/10'
                  : 'text-[var(--lc-text-muted)] hover:text-rose-300 hover:bg-white/5'
              }`}
            >
              <Heart className={`h-3.5 w-3.5 ${likeInfo.liked_by_me ? 'fill-rose-400 text-rose-400' : ''}`} />
              {likeInfo.like_count > 0 ? <span className="font-semibold">{likeInfo.like_count}</span> : null}
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-3 text-[11px] text-[var(--lc-text-muted)]">
            {user && !isSuspended ? (
              <button
                type="button"
                onClick={() => {
                  const targetThreadId = rootThreadId ?? comment.id
                  setExpandedThreads((prev) => ({ ...prev, [targetThreadId]: true }))
                  setReplyTo(comment)
                  setReplyBody('')
                }}
                className="font-semibold hover:text-[#C4A5FF] transition"
              >
                Reply
              </button>
            ) : null}

            {user && !isSuspended && comment.author_id !== user.id ? (
              <button
                type="button"
                onClick={() => setReportTarget(comment)}
                className="inline-flex items-center gap-1 hover:text-red-300 transition"
              >
                <Flag className="h-3 w-3" />
                Report
              </button>
            ) : null}

            {canDelete ? (
              confirmDeleteId === comment.id ? (
                <span className="inline-flex items-center gap-2">
                  <button
                    type="button"
                    disabled={posting}
                    onClick={() => void handleDelete(comment.id)}
                    className="text-red-300 font-semibold hover:underline"
                  >
                    Confirm delete
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteId(null)}
                    className="hover:underline"
                  >
                    Cancel
                  </button>
                </span>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmDeleteId(comment.id)}
                  className="inline-flex items-center gap-1 hover:text-red-300 transition"
                >
                  <Trash2 className="h-3 w-3" />
                  Delete
                </button>
              )
            ) : null}
          </div>

          {replyTo?.id === comment.id && user && !isSuspended ? (
            <form
              onSubmit={(e) => void handleSubmit(e, comment.id)}
              className="mt-2 rounded-2xl border border-[#8B5CF6]/45 bg-[var(--lc-surface)] p-2.5 space-y-2"
            >
              <div className="flex items-center justify-between text-[11px] text-[#C4A5FF]">
                <span>Replying to {displayAuthor}</span>
                <button
                  type="button"
                  onClick={() => setReplyTo(null)}
                  aria-label="Cancel reply"
                  className="p-0.5 hover:text-white"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
              <div className="flex items-center gap-2">
                <input
                  ref={replyInputRef}
                  type="text"
                  required
                  maxLength={2000}
                  value={replyBody}
                  onChange={(e) => setReplyBody(e.target.value)}
                  placeholder={`Add a reply to ${displayAuthor}...`}
                  className="flex-1 rounded-full border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3.5 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-[#8B5CF6]/60"
                />
                <button
                  type="submit"
                  disabled={posting || !replyBody.trim()}
                  className="inline-flex items-center gap-1 rounded-full bg-[#7041A5] hover:bg-[#8B5CF6] text-white px-3.5 py-1.5 text-[11px] font-semibold disabled:opacity-50"
                >
                  {posting ? <Loader2 className="h-3 w-3 animate-spin" /> : <Send className="h-3 w-3" />}
                  Post
                </button>
              </div>
            </form>
          ) : null}
        </div>
      </div>
    )
  }

  return (
    <div className={compact ? 'space-y-4' : 'lc-card p-5 sm:p-6 space-y-4'}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="font-bold text-base flex items-center gap-2">
            <MessageCircle className="h-4.5 w-4.5 text-[#8B5CF6]" />
            Comments ({comments.length})
          </h2>
          <p className="text-xs text-[var(--lc-text-muted)]">
            {resourceTitle
              ? `Encouragement, arrangement notes, and replies on "${resourceTitle}".`
              : 'Share worship notes, arrangement tips, and replies with the community.'}
          </p>
        </div>

        <div className="flex items-center gap-1 rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] p-0.5 text-[11px]">
          {(
            [
              { id: 'top', label: 'Top' },
              { id: 'newest', label: 'Newest' },
              { id: 'oldest', label: 'Oldest' },
            ] as const
          ).map((mode) => (
            <button
              key={mode.id}
              type="button"
              onClick={() => setSortMode(mode.id)}
              className={`rounded-lg px-2.5 py-1 font-semibold transition ${
                sortMode === mode.id
                  ? 'bg-[#7041A5] text-white'
                  : 'text-[var(--lc-text-muted)] hover:text-[var(--lc-text)]'
              }`}
            >
              {mode.label}
            </button>
          ))}
        </div>
      </div>

      {notice ? (
        <div className="rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-300">
          {notice}
        </div>
      ) : null}

      {error ? (
        <div className="rounded-xl border border-red-500/35 bg-red-500/10 px-3 py-2 text-xs text-red-300">
          {error}
        </div>
      ) : null}

      {!isUuidResource ? (
        <p className="text-xs text-[var(--lc-text-muted)]">
          Comments are enabled once this resource is saved to the cloud catalog.
        </p>
      ) : (
        <>
          {user ? (
            isSuspended ? (
              <p className="rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-300">
                Suspended accounts cannot post new comments or replies.
              </p>
            ) : (
              <form
                onSubmit={(e) => void handleSubmit(e, null)}
                className="flex items-start gap-2.5 pb-3 border-b border-[var(--lc-border)]"
              >
                {renderAvatar(
                  profile
                    ? ({
                        id: profile.id,
                        username: profile.username ?? '',
                        display_name: profile.display_name,
                        avatar_url: profile.avatar_url,
                      } as PublicCreatorProfile)
                    : undefined,
                  'h-8 w-8 mt-0.5'
                )}
                <div className="flex-1 flex flex-col sm:flex-row gap-2">
                  <input
                    type="text"
                    required
                    maxLength={2000}
                    value={body}
                    onChange={(e) => setBody(e.target.value)}
                    placeholder="Add a comment..."
                    className="flex-1 rounded-full border border-[var(--lc-border)] bg-[var(--lc-bg)] px-4 py-2 text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-[#8B5CF6]/60"
                  />
                  <button
                    type="submit"
                    disabled={posting || !body.trim()}
                    className="inline-flex items-center justify-center gap-1.5 rounded-full bg-[#7041A5] hover:bg-[#8B5CF6] text-white px-4 py-2 text-xs font-semibold disabled:opacity-50 shrink-0"
                  >
                    {posting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
                    Post
                  </button>
                </div>
              </form>
            )
          ) : (
            <p className="text-xs text-[var(--lc-text-muted)] pb-2 border-b border-[var(--lc-border)]">
              <Link to="/auth" className="text-[#C4A5FF] hover:underline font-semibold">
                Sign in
              </Link>{' '}
              to join the conversation, reply to threads, or like comments.
            </p>
          )}

          {loading ? (
            <div className="py-6 flex items-center justify-center gap-2 text-xs text-[var(--lc-text-muted)]">
              <Loader2 className="h-4 w-4 animate-spin text-[#C4A5FF]" />
              Loading discussion...
            </div>
          ) : topLevel.length === 0 ? (
            <div className="py-8 text-center space-y-1">
              <MessageCircle className="h-6 w-6 mx-auto text-[var(--lc-text-muted)]/60" />
              <p className="text-sm font-semibold">No comments yet</p>
              <p className="text-xs text-[var(--lc-text-muted)]">
                Start the conversation above with a worship note or arrangement tip.
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              {topLevel.map((root) => {
                const threadReplies = collectDescendants(root.id)
                const isExpanded = Boolean(expandedThreads[root.id])
                return (
                  <div key={root.id} className="space-y-2.5">
                    {renderCommentRow(root, false, undefined, root.id)}

                    {threadReplies.length > 0 ? (
                      <div className="ml-8 sm:ml-10 space-y-2.5">
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedThreads((prev) => ({
                              ...prev,
                              [root.id]: !isExpanded,
                            }))
                          }
                          className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[var(--lc-text-muted)] hover:text-[#C4A5FF] transition"
                        >
                          <span className="inline-block w-5 h-px bg-[var(--lc-border)]" />
                          {isExpanded ? (
                            <>
                              Hide replies <ChevronUp className="h-3 w-3" />
                            </>
                          ) : (
                            <>
                              View {threadReplies.length}{' '}
                              {threadReplies.length === 1 ? 'reply' : 'replies'}{' '}
                              <ChevronDown className="h-3 w-3" />
                            </>
                          )}
                        </button>

                        {isExpanded ? (
                          <div className="space-y-3 pl-3 border-l border-[var(--lc-border)]">
                            {threadReplies.map((reply) => {
                              const parent = comments.find((c) => c.id === reply.parent_comment_id)
                              const parentAuthor = parent ? authors[parent.author_id] : undefined
                              const parentLabel =
                                parentAuthor?.display_name || parentAuthor?.username || undefined
                              return renderCommentRow(reply, true, parentLabel, root.id)
                            })}
                          </div>
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                )
              })}
            </div>
          )}
        </>
      )}

      {reportTarget ? (
        <ReportContentModal
          contentType="comment"
          contentId={reportTarget.id}
          contentLabel={`Comment: "${reportTarget.body.slice(0, 60)}"`}
          reportedUserId={reportTarget.author_id}
          onClose={() => setReportTarget(null)}
          onSubmitted={(m) => setNotice(m)}
        />
      ) : null}
    </div>
  )
}
