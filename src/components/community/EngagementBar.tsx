import { useEffect, useState } from 'react'
import { Heart, Loader2, ThumbsDown, ThumbsUp } from 'lucide-react'
import { useAuth } from '../../contexts/AuthContext'
import { castVote, fetchLikeSummaries, fetchVoteSummaries, toggleContentLike } from '../../services/communityStore'
import { cn } from '../../lib/utils'

interface EngagementBarProps {
  contentType: 'song' | 'template' | 'quote' | 'presentation'
  contentId: string
  compact?: boolean
  initialLikeCount?: number
  initialLiked?: boolean
  initialUpvoteCount?: number
  initialVote?: -1 | 0 | 1
  onNotify?: (msg: string) => void
}

export function EngagementBar({
  contentType,
  contentId,
  compact = false,
  initialLikeCount,
  initialLiked,
  initialUpvoteCount,
  initialVote,
  onNotify,
}: EngagementBarProps) {
  const { user, isSuspended } = useAuth()
  const [likeCount, setLikeCount] = useState(initialLikeCount ?? 0)
  const [liked, setLiked] = useState(Boolean(initialLiked))
  const [upvoteCount, setUpvoteCount] = useState(initialUpvoteCount ?? 0)
  const [myVote, setMyVote] = useState<-1 | 0 | 1>(initialVote ?? 0)
  const [busyLike, setBusyLike] = useState(false)
  const [busyVote, setBusyVote] = useState(false)

  const isUuidContent = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(contentId)

  useEffect(() => {
    if (!isUuidContent) return
    if (initialLikeCount !== undefined && initialUpvoteCount !== undefined) {
      setLikeCount(initialLikeCount)
      setLiked(Boolean(initialLiked))
      setUpvoteCount(initialUpvoteCount)
      setMyVote(initialVote ?? 0)
      return
    }
    let active = true
    Promise.all([
      fetchLikeSummaries(contentType, [contentId]),
      fetchVoteSummaries(contentType, [contentId]),
    ]).then(([likesMap, votesMap]) => {
      if (!active) return
      const l = likesMap[contentId]
      const v = votesMap[contentId]
      if (l) {
        setLikeCount(l.like_count)
        setLiked(l.liked_by_me)
      }
      if (v) {
        setUpvoteCount(v.upvote_count)
        setMyVote(v.my_vote)
      }
    })
    return () => {
      active = false
    }
  }, [contentType, contentId, isUuidContent, user?.id, initialLikeCount, initialLiked, initialUpvoteCount, initialVote])

  const handleToggleLike = async () => {
    if (!user) {
      onNotify?.('Sign in to like content.')
      return
    }
    if (isSuspended) {
      onNotify?.('Suspended accounts cannot like content.')
      return
    }
    setBusyLike(true)
    try {
      const res = await toggleContentLike(contentType, contentId, user.id, liked)
      if (res.error) {
        onNotify?.(res.error)
      } else {
        setLiked(res.liked)
        setLikeCount((c) => Math.max(0, c + (res.liked ? 1 : -1)))
      }
    } finally {
      setBusyLike(false)
    }
  }

  const handleVote = async (target: -1 | 1) => {
    if (!user) {
      onNotify?.('Sign in to vote.')
      return
    }
    if (isSuspended) {
      onNotify?.('Suspended accounts cannot vote.')
      return
    }
    const nextVote: -1 | 0 | 1 = myVote === target ? 0 : target
    setBusyVote(true)
    try {
      const res = await castVote(contentType, contentId, nextVote)
      if (res.error) {
        onNotify?.(res.error)
      } else {
        const wasUp = myVote === 1
        const isUp = res.vote === 1
        if (wasUp && !isUp) setUpvoteCount((c) => Math.max(0, c - 1))
        else if (!wasUp && isUp) setUpvoteCount((c) => c + 1)
        setMyVote(res.vote)
      }
    } finally {
      setBusyVote(false)
    }
  }

  return (
    <div className="inline-flex items-center gap-1.5 flex-wrap">
      <button
        type="button"
        disabled={busyLike}
        onClick={handleToggleLike}
        title={liked ? 'Unlike' : 'Like'}
        className={cn(
          'inline-flex items-center gap-1.5 rounded-xl border transition font-medium',
          compact ? 'px-2.5 py-1 text-[11px]' : 'px-3 py-1.5 text-xs',
          liked
            ? 'bg-pink-500/15 border-pink-500/45 text-pink-300'
            : 'border-[var(--lc-border)] bg-[var(--lc-bg)] hover:border-[#8B5CF6] text-[var(--lc-text-muted)]'
        )}
      >
        {busyLike ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Heart className={cn('h-3.5 w-3.5', liked && 'fill-current')} />}
        <span>{likeCount}</span>
      </button>

      <div className="inline-flex items-center rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] overflow-hidden">
        <button
          type="button"
          disabled={busyVote}
          onClick={() => handleVote(1)}
          title="Upvote"
          className={cn(
            'inline-flex items-center gap-1 transition font-medium',
            compact ? 'px-2 py-1 text-[11px]' : 'px-2.5 py-1.5 text-xs',
            myVote === 1 ? 'bg-emerald-500/20 text-emerald-300' : 'hover:bg-[#7041A5]/15 text-[var(--lc-text-muted)]'
          )}
        >
          <ThumbsUp className="h-3.5 w-3.5" />
          <span>{upvoteCount}</span>
        </button>
        <div className="w-px h-4 bg-[var(--lc-border)]" />
        <button
          type="button"
          disabled={busyVote}
          onClick={() => handleVote(-1)}
          title="Downvote (private feedback — counts hidden publicly)"
          aria-label="Downvote"
          className={cn(
            'inline-flex items-center transition',
            compact ? 'px-2 py-1 text-[11px]' : 'px-2.5 py-1.5 text-xs',
            myVote === -1 ? 'bg-amber-500/20 text-amber-300' : 'hover:bg-[#7041A5]/15 text-[var(--lc-text-muted)]'
          )}
        >
          <ThumbsDown className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  )
}
