import { useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import {
  Copy,
  Download,
  ExternalLink,
  FileArchive,
  FileText,
  Loader2,
  Lock,
  Music2,
  Pencil,
  Presentation,
  ShieldAlert,
} from 'lucide-react'
import { EmptyState, LoadingState } from '../components/ui/StateViews'
import { useAuth } from '../contexts/AuthContext'
import { useToast } from '../contexts/ToastContext'
import { exportDeckAsZip, exportDeckToPdf } from '../lib/exporter'
import { getSupabaseErrorMessage, supabase } from '../lib/supabase'
import { createSongUnified, getSongDetailUnified } from '../services/songStore'
import { duplicateDeckExplicit, fetchDeckById } from '../services/studioStore'
import {
  createDefaultBackground,
  createDefaultTextStyle,
  type PresentationDeck,
  type SlideLayer,
  type StudioSlide,
} from '../types/studio'

const SHARE_BUNDLE_RPC_ENABLED = import.meta.env.VITE_ENABLE_SHARE_BUNDLE_RPC === 'true'

interface SharedPresentationBundlePayload {
  permission?: string
  granted_mode?: string
  can_edit?: boolean
  presentation?: {
    id: string
    title?: string
    content_category?: PresentationDeck['contentCategory']
    aspect_ratio?: PresentationDeck['aspectRatio']
    canvas_width?: number
    canvas_height?: number
    dimension_unit?: PresentationDeck['unit']
    header_footer_config?: PresentationDeck['headerFooter']
    theme_config?: { slidesSnapshot?: StudioSlide[] } | null
  }
  slides?: Array<{
    id: string
    group_name?: string
    sort_order?: number
    label?: string
    background_config?: Partial<StudioSlide['background']>
    transition_config?: Partial<StudioSlide['transition']>
    duration_seconds?: number
    speaker_notes?: string
    elements?: Array<{
      id: string
      element_type?: SlideLayer['type']
      layer_name?: string
      z_index?: number
      x?: number
      y?: number
      width?: number
      height?: number
      rotation?: number
      is_locked?: boolean
      is_visible?: boolean
      content?: string
      metadata_binding?: string
      style_config?: Record<string, unknown>
      animation_config?: Partial<SlideLayer['animation']>
    }>
  }>
}

interface SharedSongBundlePayload {
  resource_type?: string
  permission?: string
  granted_mode?: string
  can_edit?: boolean
  song?: {
    id: string
    title: string
    slug: string
    artist_name?: string
    original_key?: string
  }
  sections?: Array<{
    id: string
    section_type?: string
    section_label?: string
    sort_order?: number
    content?: string
  }>
  chord_pro?: string
}

function isMissingRpcError(err: unknown): boolean {
  const code = (err as { code?: string } | null)?.code ?? ''
  const msg = (err as { message?: string } | null)?.message ?? ''
  return code === '42883' || code === 'PGRST202' || /could not find the function/i.test(msg)
}

function mapBundleToDeck(bundle: SharedPresentationBundlePayload): PresentationDeck | null {
  const p = bundle.presentation
  if (!p?.id) return null
  const snapshot = p.theme_config?.slidesSnapshot
  const slides: StudioSlide[] =
    Array.isArray(snapshot) && snapshot.length > 0
      ? snapshot
      : (bundle.slides ?? []).map((slideRow, idx) => ({
          id: slideRow.id,
          label: slideRow.label || `Slide ${idx + 1}`,
          groupName: slideRow.group_name,
          background: createDefaultBackground(slideRow.background_config),
          transition: {
            type: slideRow.transition_config?.type ?? 'crossfade',
            durationMs: Number(slideRow.transition_config?.durationMs ?? 450),
            delayMs: Number(slideRow.transition_config?.delayMs ?? 0),
            easing: slideRow.transition_config?.easing ?? 'ease-in-out',
          },
          speakerNotes: slideRow.speaker_notes || '',
          durationSeconds: Number(slideRow.duration_seconds ?? 8),
          layers: (slideRow.elements ?? []).map((el) => {
            const styleCfg = (el.style_config ?? {}) as Record<string, unknown>
            return {
              id: el.id,
              type: el.element_type ?? 'text',
              name: el.layer_name || 'Layer',
              zIndex: Number(el.z_index ?? 1),
              x: Number(el.x ?? 160),
              y: Number(el.y ?? 300),
              width: Number(el.width ?? 1600),
              height: Number(el.height ?? 480),
              rotation: Number(el.rotation ?? 0),
              locked: Boolean(el.is_locked),
              visible: el.is_visible !== false,
              content: el.content ?? '',
              metadataBinding: el.metadata_binding,
              textStyle:
                (el.element_type ?? 'text') === 'text' || el.element_type === 'metadata_tag'
                  ? createDefaultTextStyle(styleCfg as Partial<NonNullable<SlideLayer['textStyle']>>)
                  : undefined,
              mediaStyle:
                el.element_type === 'image' || el.element_type === 'shape'
                  ? {
                      opacity: 1,
                      brightness: 100,
                      contrast: 100,
                      saturation: 100,
                      blur: 0,
                      blendMode: 'normal',
                      maskShape: 'none',
                      borderRadius: 0,
                      ...(styleCfg as Partial<NonNullable<SlideLayer['mediaStyle']>>),
                    }
                  : undefined,
              animation: {
                type: el.animation_config?.type ?? 'fade-in',
                phase: el.animation_config?.phase ?? 'entry',
                startMs: Number(el.animation_config?.startMs ?? 0),
                durationMs: Number(el.animation_config?.durationMs ?? 450),
                delayMs: Number(el.animation_config?.delayMs ?? 0),
                easing: el.animation_config?.easing ?? 'ease-out',
                order: Number(el.animation_config?.order ?? 1),
              },
            }
          }),
        }))

  return {
    id: p.id,
    title: p.title || 'Shared Presentation',
    contentCategory: p.content_category || 'worship_lyrics',
    aspectRatio: p.aspect_ratio || '16:9',
    width: Number(p.canvas_width ?? 1920),
    height: Number(p.canvas_height ?? 1080),
    unit: p.dimension_unit || 'px',
    isPublic: false,
    headerFooter: p.header_footer_config || {},
    slides,
    updatedAt: new Date().toISOString(),
  }
}

interface ResolvedLink {
  id: string
  resource_type: string
  resource_id: string
  permission: 'view' | 'download' | 'duplicate' | 'edit'
  created_by?: string
}

interface PreviewMeta {
  title: string
  subtitle: string
  isPublic: boolean
  slug?: string
}

const PERMISSION_SUMMARY: Record<ResolvedLink['permission'], string> = {
  view: 'View Only — read or project without copying, downloading, or editing the original.',
  download: 'View & Download — view plus offline file export (PDF/Slides or Lyrics/ChordPro).',
  duplicate: 'View & Duplicate — save an independent private copy to your own library.',
  edit: 'Collaborate / Edit — open in Studio or Song Editor (requires workspace or direct invitation).',
}

export function SharedResourcePage() {
  const { token } = useParams<{ token: string }>()
  const { user } = useAuth()
  const { showToast } = useToast()
  const navigate = useNavigate()
  const [resolved, setResolved] = useState<ResolvedLink | null>(null)
  const [preview, setPreview] = useState<PreviewMeta | null>(null)
  const [loading, setLoading] = useState(true)
  const [rpcError, setRpcError] = useState<string | null>(null)
  const [actionBusy, setActionBusy] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)

  useEffect(() => {
    if (!supabase || !token) {
      setLoading(false)
      return
    }
    let active = true
    setLoading(true)
    setPreview(null)
    setRpcError(null)
    void (async () => {
      try {
        const { data, error: resolveErr } = await supabase.rpc('resolve_shared_link', { link_token: token })
        if (!active) return
        if (resolveErr) {
          setRpcError(getSupabaseErrorMessage(resolveErr, 'Could not verify shared link right now.'))
          setResolved(null)
          return
        }
        const row = (Array.isArray(data) ? data[0] : data) as ResolvedLink | undefined
        if (!row) {
          setResolved(null)
          return
        }
        setResolved(row)

        const isSongType =
          row.resource_type === 'song' || row.resource_type === 'lyrics' || row.resource_type === 'chords'

        if (isSongType) {
          const { data: s } = await supabase
            .from('songs')
            .select('title, artist_name, original_key, is_public, slug')
            .eq('id', row.resource_id)
            .maybeSingle()
          if (active && s) {
            setPreview({
              title: String(s.title || 'Shared Worship Song'),
              subtitle: `${s.artist_name || 'Worship Catalog'} • Key ${s.original_key || 'C'}`,
              isPublic: s.is_public !== false,
              slug: typeof s.slug === 'string' ? s.slug : undefined,
            })
          } else if (active && SHARE_BUNDLE_RPC_ENABLED && user) {
            const { data: bundleData, error: bundleErr } = await supabase.rpc('get_shared_song_bundle', {
              p_token: token,
              p_requested_mode: 'view',
            })
            const bundle = bundleData as SharedSongBundlePayload | null
            if (active && !bundleErr && bundle?.song) {
              setPreview({
                title: String(bundle.song.title || 'Shared Worship Song'),
                subtitle: `${bundle.song.artist_name || 'Worship Catalog'} • Key ${bundle.song.original_key || 'C'}`,
                isPublic: false,
                slug: bundle.song.slug,
              })
            }
          }
        } else if (row.resource_type === 'presentation') {
          const { data: p } = await supabase
            .from('presentations')
            .select('title, aspect_ratio, is_public')
            .eq('id', row.resource_id)
            .maybeSingle()
          if (active && p) {
            setPreview({
              title: String(p.title || 'Shared Presentation'),
              subtitle: `Aspect ${p.aspect_ratio || '16:9'}`,
              isPublic: p.is_public === true,
            })
          } else if (active && SHARE_BUNDLE_RPC_ENABLED && user) {
            const { data: bundleData, error: bundleErr } = await supabase.rpc('get_shared_presentation_bundle', {
              p_token: token,
              p_requested_mode: 'view',
            })
            const bundle = bundleData as SharedPresentationBundlePayload | null
            if (active && !bundleErr && bundle?.presentation) {
              setPreview({
                title: String(bundle.presentation.title || 'Shared Presentation'),
                subtitle: `Aspect ${bundle.presentation.aspect_ratio || '16:9'}`,
                isPublic: false,
              })
            }
          }
        }
      } catch (err) {
        if (active) {
          setRpcError(getSupabaseErrorMessage(err, 'Unable to resolve shared link.'))
        }
      } finally {
        if (active) setLoading(false)
      }
    })()
    return () => {
      active = false
    }
  }, [token, user?.id])

  if (loading) return <LoadingState label="Resolving shared link..." />

  if (rpcError) {
    return (
      <EmptyState
        icon={<ShieldAlert className="h-6 w-6 text-red-400" />}
        title="Unable to verify shared link"
        description={rpcError}
        action={
          <Link to="/" className="rounded-xl bg-[#7041A5] text-white px-4 py-2 text-xs font-semibold">
            Return Home
          </Link>
        }
      />
    )
  }

  if (!resolved) {
    return (
      <EmptyState
        icon={<ShieldAlert className="h-6 w-6 text-amber-400" />}
        title="Shared link unavailable or revoked"
        description="This link is invalid, expired, revoked by its owner, or the underlying resource was deleted."
        action={
          <Link to="/" className="rounded-xl bg-[#7041A5] text-white px-4 py-2 text-xs font-semibold">
            Return Home
          </Link>
        }
      />
    )
  }

  const songTarget = preview?.slug || resolved.resource_id
  const isSongResource =
    resolved.resource_type === 'song' ||
    resolved.resource_type === 'lyrics' ||
    resolved.resource_type === 'chords'
  const canDownload = resolved.permission === 'download'
  const canDuplicate = resolved.permission === 'duplicate' || resolved.permission === 'edit'
  const canEdit = resolved.permission === 'edit'
  const isPublicResource = preview?.isPublic === true
  const needsAuthOrInvite = !preview && !user
  const blockedPrivateByRls = Boolean(user && !preview)

  const handleDownloadPresentation = async (kind: 'pdf' | 'zip') => {
    if (!canDownload) return
    setActionBusy(kind)
    setActionError(null)
    try {
      let deck: PresentationDeck | null = null
      if (SHARE_BUNDLE_RPC_ENABLED && user && supabase && token) {
        const { data: bundleData, error: bundleErr } = await supabase.rpc('get_shared_presentation_bundle', {
          p_token: token,
          p_requested_mode: 'download',
        })
        if (bundleErr) {
          if (!isMissingRpcError(bundleErr)) {
            throw bundleErr
          }
        } else if (bundleData) {
          deck = mapBundleToDeck(bundleData as SharedPresentationBundlePayload)
        }
      }
      if (!deck) {
        deck = await fetchDeckById(resolved.resource_id, user?.id)
      }
      if (!deck) {
        throw new Error('Presentation data is restricted by RLS. Ask the owner for collaborator access or public publication.')
      }
      if (kind === 'pdf') {
        await exportDeckToPdf(deck, deck.slides, { quality: 'high' })
        showToast('Downloaded presentation PDF.', 'success')
      } else {
        await exportDeckAsZip(deck, deck.slides, 'svg')
        showToast('Downloaded slide deck SVG bundle (.zip).', 'success')
      }
    } catch (err) {
      const msg = getSupabaseErrorMessage(err, 'Could not download shared presentation.')
      setActionError(msg)
      showToast(msg, 'error')
    } finally {
      setActionBusy(null)
    }
  }

  const handleDuplicatePresentation = async () => {
    if (!user || !canDuplicate) return
    setActionBusy('duplicate')
    setActionError(null)
    try {
      if (SHARE_BUNDLE_RPC_ENABLED && supabase && token) {
        const { data: newDeckId, error: dupErr } = await supabase.rpc('duplicate_shared_presentation', {
          p_token: token,
        })
        if (!dupErr && typeof newDeckId === 'string' && newDeckId) {
          showToast('Independent private copy saved to your Presentations Library.', 'success')
          navigate(`/studio/${newDeckId}`)
          return
        }
        if (dupErr && !isMissingRpcError(dupErr)) {
          throw dupErr
        }
      }
      const deck = await fetchDeckById(resolved.resource_id, user.id)
      if (!deck) {
        throw new Error('Cannot duplicate: presentation data is restricted by current RLS rules.')
      }
      const res = await duplicateDeckExplicit(deck, user.id)
      if (!res.ok || !res.savedDeck) {
        throw new Error(res.error || 'Could not duplicate presentation to your library.')
      }
      showToast('Independent private copy saved to your Presentations Library.', 'success')
      navigate(`/studio/${res.savedDeck.id}`)
    } catch (err) {
      const msg = getSupabaseErrorMessage(err, 'Could not duplicate presentation.')
      setActionError(msg)
      showToast(msg, 'error')
    } finally {
      setActionBusy(null)
    }
  }

  const handleDownloadSong = async () => {
    if (!canDownload) return
    setActionBusy('song_download')
    setActionError(null)
    try {
      let songMeta: { title: string; artist_name: string; original_key?: string; slug?: string } | null = null
      let chordPro = ''
      let sections: Array<{ section_label: string; content: string }> = []

      if (SHARE_BUNDLE_RPC_ENABLED && user && supabase && token) {
        const { data: bundleData, error: bundleErr } = await supabase.rpc('get_shared_song_bundle', {
          p_token: token,
          p_requested_mode: 'download',
        })
        if (bundleErr) {
          if (!isMissingRpcError(bundleErr)) {
            throw bundleErr
          }
        } else {
          const bundle = bundleData as SharedSongBundlePayload | null
          if (bundle?.song) {
            songMeta = {
              title: bundle.song.title,
              artist_name: bundle.song.artist_name || 'Worship Catalog',
              original_key: bundle.song.original_key || 'C',
              slug: bundle.song.slug,
            }
            chordPro = bundle.chord_pro || ''
            sections = (bundle.sections ?? []).map((s) => ({
              section_label: s.section_label || 'Section',
              content: s.content || '',
            }))
          }
        }
      }

      if (!songMeta) {
        const detail = await getSongDetailUnified(songTarget, user?.id)
        if (!detail.song) {
          throw new Error('Song content is restricted or unavailable.')
        }
        songMeta = detail.song
        chordPro = detail.chordPro
        sections = detail.sections
      }

      const hasChords = Boolean(chordPro.trim())
      const ext = hasChords ? 'cho' : 'txt'
      const body = hasChords
        ? `{title: ${songMeta.title}}\n{artist: ${songMeta.artist_name}}\n{key: ${songMeta.original_key || 'C'}}\n\n${chordPro}`
        : `${songMeta.title}\n${songMeta.artist_name}\nKey: ${songMeta.original_key || 'C'}\n\n${
            sections.map((s) => `[${s.section_label}]\n${s.content}`).join('\n\n') ||
            'No lyrics stored.'
          }`
      const blob = new Blob([body], { type: 'text/plain;charset=utf-8' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `${songMeta.slug || 'shared-song'}.${ext}`
      a.click()
      URL.revokeObjectURL(url)
      showToast(`Downloaded ${songMeta.slug || 'shared-song'}.${ext}`, 'success')
    } catch (err) {
      const msg = getSupabaseErrorMessage(err, 'Could not download shared song.')
      setActionError(msg)
      showToast(msg, 'error')
    } finally {
      setActionBusy(null)
    }
  }

  const handleDuplicateSong = async () => {
    if (!user || !canDuplicate) return
    setActionBusy('song_duplicate')
    setActionError(null)
    try {
      if (SHARE_BUNDLE_RPC_ENABLED && supabase && token) {
        const { data: newSlug, error: dupErr } = await supabase.rpc('duplicate_shared_song', {
          p_token: token,
        })
        if (!dupErr && typeof newSlug === 'string' && newSlug) {
          showToast('Saved independent private copy to your Song Library.', 'success')
          navigate(`/songs/${encodeURIComponent(newSlug)}`)
          return
        }
        if (dupErr && !isMissingRpcError(dupErr)) {
          throw dupErr
        }
      }
      const detail = await getSongDetailUnified(songTarget, user.id)
      if (!detail.song) {
        throw new Error('Cannot duplicate: song data is private or unavailable under current RLS.')
      }
      const lyricsText = detail.sections.map((s) => `[${s.section_label}]\n${s.content}`).join('\n\n')
      const created = await createSongUnified(
        {
          title: `${detail.song.title} (Copy)`,
          artist_name: detail.song.artist_name,
          worship_band: detail.song.worship_band,
          original_key: detail.song.original_key,
          tempo_bpm: detail.song.tempo_bpm,
          time_signature: detail.song.time_signature,
          language: detail.song.language,
          category_name: detail.song.category_name,
          bible_references: detail.song.bible_references,
          description: detail.song.description,
          cover_url: detail.song.cover_url,
          cover_attribution: detail.song.cover_attribution,
          youtube_url: detail.song.youtube_url,
          lyricsText,
          chordProText: detail.chordPro,
          credits: `${detail.song.credits ? `${detail.song.credits} • ` : ''}Copied via share link from "${detail.song.title}"`,
          copyright_info: detail.song.copyright_info,
          is_public: false,
          moderation_status: 'unpublished',
        },
        user.id
      )
      showToast('Saved independent private copy to your Song Library.', 'success')
      navigate(`/songs/${created.slug}`)
    } catch (err) {
      const msg = getSupabaseErrorMessage(err, 'Could not duplicate shared song.')
      setActionError(msg)
      showToast(msg, 'error')
    } finally {
      setActionBusy(null)
    }
  }

  return (
    <div className="max-w-lg mx-auto lc-card p-6 sm:p-8 space-y-4 my-8 text-center">
      <div className="mx-auto h-12 w-12 rounded-2xl bg-[#7041A5]/20 border border-[#8B5CF6]/40 flex items-center justify-center text-[#C4A5FF]">
        {isSongResource ? <Music2 className="h-6 w-6" /> : <Presentation className="h-6 w-6" />}
      </div>
      <span className="inline-block rounded-lg bg-[#7041A5]/20 text-[#C4A5FF] px-3 py-1 text-xs font-semibold uppercase">
        Shared {resolved.resource_type} • Permission: {resolved.permission}
      </span>
      <h1 className="text-xl font-bold">{preview?.title || `Shared ${resolved.resource_type}`}</h1>
      {preview?.subtitle ? <p className="text-xs text-[var(--lc-text-muted)]">{preview.subtitle}</p> : null}
      <p className="text-[11px] text-[var(--lc-text-muted)]">{PERMISSION_SUMMARY[resolved.permission]}</p>

      {needsAuthOrInvite ? (
        <div className="rounded-xl border border-amber-500/35 bg-amber-500/10 p-3 text-xs text-amber-200 flex items-center gap-2 text-left">
          <Lock className="h-4 w-4 shrink-0" />
          <span>
            This shared resource may be private or require an authenticated worship team account. Sign in to verify access.
          </span>
        </div>
      ) : null}

      {blockedPrivateByRls ? (
        <div className="rounded-xl border border-amber-500/35 bg-amber-500/10 p-3 text-xs text-amber-200 flex items-start gap-2 text-left">
          <Lock className="h-4 w-4 shrink-0 mt-0.5" />
          <span>
            This token resolved, but the underlying {resolved.resource_type} is private and database RLS does not currently grant your account read access. Ask the creator to invite you via Workspace/Collaboration or publish it publicly.
          </span>
        </div>
      ) : null}

      {actionError ? (
        <p className="rounded-xl border border-red-500/35 bg-red-500/10 p-3 text-xs text-red-300 text-left">
          {actionError}
        </p>
      ) : null}

      <div className="flex flex-wrap justify-center gap-2.5 pt-2">
        {!user && isPublicResource ? (
          <>
            {!isSongResource ? (
              <button
                type="button"
                onClick={() => navigate(`/present/${resolved.resource_id}`)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#7041A5] text-white px-4 py-2 text-xs font-semibold"
              >
                <ExternalLink className="h-3.5 w-3.5" /> Present Live
              </button>
            ) : null}
            <Link
              to={`/auth?redirect=${encodeURIComponent(`/share/${token || ''}`)}`}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[#8B5CF6]/50 px-4 py-2 text-xs font-semibold text-[#C4A5FF]"
            >
              Sign In for Full Actions ({resolved.permission})
            </Link>
          </>
        ) : !user ? (
          <Link
            to={`/auth?redirect=${encodeURIComponent(`/share/${token || ''}`)}`}
            className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#7041A5] to-[#8B5CF6] text-white px-4 py-2 text-xs font-semibold"
          >
            Sign In to Open ({resolved.permission})
          </Link>
        ) : isSongResource ? (
          <>
            <button
              type="button"
              disabled={blockedPrivateByRls}
              onClick={() => navigate(`/songs/${encodeURIComponent(songTarget)}`)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#7041A5] text-white px-4 py-2 text-xs font-semibold disabled:opacity-45"
            >
              {canEdit ? <Pencil className="h-3.5 w-3.5" /> : <ExternalLink className="h-3.5 w-3.5" />}
              {canEdit ? 'Open in Song Editor' : 'View Song'}
            </button>

            {canDownload ? (
              <button
                type="button"
                disabled={blockedPrivateByRls || actionBusy !== null}
                onClick={() => void handleDownloadSong()}
                className="inline-flex items-center gap-1.5 rounded-xl border border-[#8B5CF6]/45 bg-[#7041A5]/15 px-4 py-2 text-xs font-semibold text-[#C4A5FF] disabled:opacity-45"
              >
                {actionBusy === 'song_download' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
                Download Lyrics / ChordPro
              </button>
            ) : null}

            {canDuplicate ? (
              <button
                type="button"
                disabled={blockedPrivateByRls || actionBusy !== null}
                onClick={() => void handleDuplicateSong()}
                className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--lc-border)] hover:border-[#8B5CF6] px-4 py-2 text-xs font-semibold disabled:opacity-45"
              >
                {actionBusy === 'song_duplicate' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Copy className="h-3.5 w-3.5" />}
                Duplicate to My Library
              </button>
            ) : null}
          </>
        ) : (
          <>
            <button
              type="button"
              disabled={blockedPrivateByRls}
              onClick={() => navigate(`/present/${resolved.resource_id}`)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#7041A5] text-white px-4 py-2 text-xs font-semibold disabled:opacity-45"
            >
              <ExternalLink className="h-3.5 w-3.5" /> Present Live
            </button>

            {canDownload ? (
              <>
                <button
                  type="button"
                  disabled={blockedPrivateByRls || actionBusy !== null}
                  onClick={() => void handleDownloadPresentation('pdf')}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-[#8B5CF6]/45 bg-[#7041A5]/15 px-3.5 py-2 text-xs font-semibold text-[#C4A5FF] disabled:opacity-45"
                >
                  {actionBusy === 'pdf' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FileText className="h-3.5 w-3.5" />}
                  Download PDF
                </button>
                <button
                  type="button"
                  disabled={blockedPrivateByRls || actionBusy !== null}
                  onClick={() => void handleDownloadPresentation('zip')}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-[#8B5CF6]/45 bg-[#7041A5]/15 px-3.5 py-2 text-xs font-semibold text-[#C4A5FF] disabled:opacity-45"
                >
                  {actionBusy === 'zip' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FileArchive className="h-3.5 w-3.5" />}
                  Download Slides (.zip)
                </button>
              </>
            ) : null}

            {canDuplicate ? (
              <button
                type="button"
                disabled={blockedPrivateByRls || actionBusy !== null}
                onClick={() => void handleDuplicatePresentation()}
                className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--lc-border)] hover:border-[#8B5CF6] px-4 py-2 text-xs font-semibold disabled:opacity-45"
              >
                {actionBusy === 'duplicate' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Copy className="h-3.5 w-3.5" />}
                Duplicate to My Library
              </button>
            ) : null}

            {canEdit ? (
              <button
                type="button"
                disabled={blockedPrivateByRls}
                onClick={() => navigate(`/studio?deck=${resolved.resource_id}`)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-500/40 bg-emerald-500/15 text-emerald-200 px-4 py-2 text-xs font-semibold disabled:opacity-45"
              >
                <Pencil className="h-3.5 w-3.5" /> Open in Studio (Edit)
              </button>
            ) : null}
          </>
        )}
      </div>
    </div>
  )
}
