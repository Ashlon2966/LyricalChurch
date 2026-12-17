import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { CornerDownRight, Flag, Loader2, MessageSquare, Send, Trash2, User } from 'lucide-react'
import { useAuth } from '../../contexts/AuthContext'
import { useToast } from '../../contexts/ToastContext'
import { validateRequiredText } from '../../lib/formValidation'
import { getSupabaseErrorMessage, supabase } from '../../lib/supabase'
import { fetchPublicCreatorsMap } from '../../services/communityStore'
import type { CommentItem, CommentResourceType, PublicCreatorProfile } from '../../types/database'
import { ReportContentModal } from './ReportContentModal'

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
  const { user, isPlatformModerator, isSuspended } = useAuth()
  const { showToast } = useToast()
  const [comments, setComments] = useState<CommentItem[]>([])
  const [authors, setAuthors] = useState<Record<string, PublicCreatorProfile>>({})
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [body, setBody] = useState('')
  const [replyTo, setReplyTo] = useState<CommentItem | null>(null)
  const [replyBody, setReplyBody] = useState('')
  const [posting, setPosting] = useState(false)
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null)
  const [reportTarget, setReportTarget] = useState<CommentItem | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  const isUuidResource = /^[0-9a-f-]{36}$/i.test(resourceId)

  const loadComments = useCallback(async (silent = false) => {
    if (!supabase || !isUuidResource) {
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
      if (authorIds.length > 0) {
        setAuthors(await fetchPublicCreatorsMap(authorIds))
      }
    } catch (err) {
      setError(getSupabaseErrorMessage(err, 'Unable to load comments.'))
    } finally {
      setLoading(false)
    }
  }, [resourceType, resourceId, isUuidResource])

  useEffect(() => {
    void loadComments()
  }, [loadComments])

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
    return { topLevel: tops, repliesByParent: byParent }
  }, [comments])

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

  const renderComment = (comment: CommentItem, depth = 0) => {
    const author = authors[comment.author_id]
    const replies = repliesByParent.get(comment.id) ?? []
    const canDelete = Boolean(
      user && (isPlatformModerator || (comment.author_id === user.id && !isSuspended))
    )

    return (
      <div
        key={comment.id}
        className={`space-y-2 ${depth > 0 ? 'ml-5 sm:ml-8 pl-3 border-l-2 border-[#8B5CF6]/30' : ''}`}
      >
        <div className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] p-3.5 text-xs space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              {author?.avatar_url ? (
                <img
                  src={author.avatar_url}
                  alt={author.display_name || author.username}
                  className="h-6 w-6 rounded-full object-cover shrink-0"
                />
              ) : (
                <div className="h-6 w-6 rounded-full bg-[#7041A5]/35 text-[#C4A5FF] flex items-center justify-center shrink-0">
                  <User className="h-3.5 w-3.5" />
                </div>
              )}
              {author?.username ? (
                <Link to={`/creator/${author.username}`} className="font-semibold text-[#C4A5FF] hover:underline truncate">
                  {author.display_name || `@${author.username}`}
                </Link>
              ) : (
                <span className="font-semibold">Church Member</span>
              )}
              <span className="text-[11px] text-[var(--lc-text-muted)]">
                • {new Date(comment.created_at).toLocaleString()}
              </span>
            </div>

            <div className="flex items-center gap-2">
              {user && !isSuspended ? (
                <button
                  type="button"
                  onClick={() => {
                    setReplyTo(comment)
                    setReplyBody('')
                  }}
                  className="inline-flex items-center gap-1 text-[11px] text-[#C4A5FF] hover:underline"
                >
                  <CornerDownRight className="h-3 w-3" />
                  Reply
                </button>
              ) : null}
              {user && !isSuspended && comment.author_id !== user.id ? (
                <button
                  type="button"
                  onClick={() => setReportTarget(comment)}
                  title="Report comment"
                  className="text-[var(--lc-text-muted)] hover:text-red-300"
                >
                  <Flag className="h-3 w-3" />
                </button>
              ) : null}
              {canDelete ? (
                confirmDeleteId === comment.id ? (
                  <span className="inline-flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={posting}
                      onClick={() => void handleDelete(comment.id)}
                      className="text-red-300 font-semibold hover:underline"
                    >
                      Confirm
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteId(null)}
                      className="text-[var(--lc-text-muted)] hover:underline"
                    >
                      Cancel
                    </button>
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteId(comment.id)}
                    title="Delete comment"
                    className="text-[var(--lc-text-muted)] hover:text-red-300"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                )
              ) : null}
            </div>
          </div>

          <p className="text-xs sm:text-sm whitespace-pre-wrap leading-relaxed">{comment.body}</p>

          {replyTo?.id === comment.id && user && !isSuspended ? (
            <form onSubmit={(e) => void handleSubmit(e, comment.id)} className="pt-2 space-y-2">
              <textarea
                rows={2}
                required
                maxLength={2000}
                value={replyBody}
                onChange={(e) => setReplyBody(e.target.value)}
                placeholder={`Reply to ${author?.display_name || 'this comment'}...`}
                className="w-full rounded-xl border border-[#8B5CF6]/45 bg-[var(--lc-surface)] px-3 py-2 text-xs"
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setReplyTo(null)}
                  className="rounded-lg border border-[var(--lc-border)] px-3 py-1 text-[11px]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={posting}
                  className="inline-flex items-center gap-1 rounded-lg bg-[#7041A5] hover:bg-[#8B5CF6] text-white px-3 py-1 text-[11px] font-semibold"
                >
                  {posting ? <Loader2 className="h-3 w-3 animate-spin" /> : <Send className="h-3 w-3" />}
                  Post Reply
                </button>
              </div>
            </form>
          ) : null}
        </div>

        {replies.length > 0 ? (
          <div className="space-y-2">
            {replies.map((r) => renderComment(r, Math.min(depth + 1, 3)))}
          </div>
        ) : null}
      </div>
    )
  }

  return (
    <div className={compact ? 'space-y-4' : 'lc-card p-6 space-y-4'}>
      <div className="flex items-center justify-between gap-2">
        <div>
          <h2 className="font-bold text-base flex items-center gap-2">
            <MessageSquare className="h-4 w-4 text-[#8B5CF6]" />
            Community Discussion ({comments.length})
          </h2>
          <p className="text-xs text-[var(--lc-text-muted)]">
            {resourceTitle
              ? `Share encouragement, arrangement tips, or replies on "${resourceTitle}".`
              : 'Share worship notes, arrangement tips, and replies with the community.'}
          </p>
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
              <form onSubmit={(e) => void handleSubmit(e, null)} className="space-y-2">
                <textarea
                  rows={2}
                  required
                  maxLength={2000}
                  value={body}
                  onChange={(e) => setBody(e.target.value)}
                  placeholder="Write a comment or arrangement note..."
                  className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3.5 py-2.5 text-xs sm:text-sm"
                />
                <div className="flex items-center justify-between text-[11px] text-[var(--lc-text-muted)]">
                  <span>{body.length}/2000</span>
                  <button
                    type="submit"
                    disabled={posting || !body.trim()}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-[#7041A5] hover:bg-[#8B5CF6] text-white px-4 py-2 text-xs font-semibold disabled:opacity-50"
                  >
                    {posting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
                    Post Comment
                  </button>
                </div>
              </form>
            )
          ) : (
            <p className="text-xs text-[var(--lc-text-muted)]">
              <Link to="/auth" className="text-[#C4A5FF] hover:underline font-semibold">
                Sign in
              </Link>{' '}
              to join the discussion or reply to existing comments.
            </p>
          )}

          {loading ? (
            <div className="py-4 flex items-center gap-2 text-xs text-[var(--lc-text-muted)]">
              <Loader2 className="h-4 w-4 animate-spin text-[#C4A5FF]" />
              Loading comments...
            </div>
          ) : topLevel.length === 0 ? (
            <p className="text-xs text-[var(--lc-text-muted)] py-2">
              No comments yet. Be the first to share a note or reply!
            </p>
          ) : (
            <div className="space-y-3">{topLevel.map((c) => renderComment(c, 0))}</div>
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
