import { useCallback, useEffect, useState, type ChangeEvent, type FormEvent } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import {
  ArrowLeft,
  BookOpen,
  Camera,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  Edit3,
  ExternalLink,
  Flag,
  FolderPlus,
  GitBranch,
  Guitar,
  Heart,
  ImagePlus,
  ListOrdered,
  ListPlus,
  Loader2,
  Lock,
  MessageSquarePlus,
  Minus,
  Music2,
  Plus,
  Presentation,
  RotateCcw,
  Send,
  Settings2,
  Share2,
  ShieldCheck,
  Sparkles,
  Trash2,
  User,
  X,
} from 'lucide-react'
import { CommentsSection } from '../components/community/CommentsSection'
import { EngagementBar } from '../components/community/EngagementBar'
import { ReportContentModal } from '../components/community/ReportContentModal'
import { ShareResourceModal } from '../components/community/ShareResourceModal'
import { ChordEditor, ChordSheetDisplay } from '../components/songs/ChordEditor'
import { LyricsEditor } from '../components/songs/LyricsEditor'
import { SongArtworkModal } from '../components/songs/SongArtworkModal'
import { ImageCropperModal } from '../components/media/ImageCropperModal'
import { YouTubeIntegration } from '../components/songs/YouTubeIntegration'
import { EmptyState, ErrorState, LoadingState } from '../components/ui/StateViews'
import { AutoResizeTextarea } from '../components/ui/AutoResizeTextarea'
import { useAuth } from '../contexts/AuthContext'
import {
  ALL_MUSICAL_KEYS,
  MAJOR_KEY_OPTIONS,
  MINOR_KEY_OPTIONS,
  WORSHIP_INSTRUMENTS,
  getSemitoneDiff,
  normalizeKeySignature,
  transposeChordPro,
} from '../lib/chords'
import { collectYouTubeThumbnailCandidates } from '../lib/youtube'
import { validateNumericRange, validateRequiredText } from '../lib/formValidation'
import { parseLyricsToBlocks } from '../lib/lyricSplitter'
import { expandChordProByArrangement, expandSongSectionsByArrangement } from '../lib/songArrangement'
import {
  encodeSongVariantTags,
  organizeSongFamilyVersions,
  parseSongVariantMeta,
  type OrganizedSongVersion,
} from '../lib/songVariants'
import type { CanonicalSongEntry, SongMusicalVersion } from '../lib/songCanonical'
import { getSupabaseErrorMessage, supabase } from '../lib/supabase'
import {
  fetchPublicCreatorsMap,
  fetchSongSuggestions,
  reviewSongSuggestion,
  submitSongSuggestion,
} from '../services/communityStore'
import { submitDeletionRequest } from '../services/deletionRequestsStore'
import {
  addMusicalVersionUnified,
  createLocalOrCloudCollection,
  createSongUnified,
  getFavouriteSongIds,
  getSongDetailUnified,
  listCollectionsUnified,
  listSongsUnified,
  promoteCanonicalDefaultVersionUnified,
  removeMusicalVersionUnified,
  removeSongCoverImage,
  setUserDefaultSongVersion,
  submitNewLinkedSongVersion,
  submitPrivateSongForReview,
  toggleFavouriteSongUnified,
  updateMusicalVersionContentUnified,
  updateSongDetailsUnified,
  uploadSongCoverImage,
} from '../services/songStore'
import type {
  Collection,
  LyricSection,
  PublicCreatorProfile,
  Song,
  SongEditSuggestion,
  SuggestionCategory,
  Workspace,
  YoutubeVideoRef,
} from '../types/database'

type SongTab = 'lyrics' | 'chords' | 'edit_lyrics' | 'edit_chords'

export function SongDetailPage() {
  const { id } = useParams<{ id: string }>()
  const [searchParams, setSearchParams] = useSearchParams()
  const activeVersionParam = searchParams.get('version')
  const { user, isPlatformAdmin, isSuperAdmin, isPlatformOwner, isSuspended } = useAuth()
  const navigate = useNavigate()

  const [song, setSong] = useState<Song | null>(null)
  const [canonicalEntry, setCanonicalEntry] = useState<CanonicalSongEntry | null>(null)
  const [selectedVersion, setSelectedVersion] = useState<SongMusicalVersion | null>(null)
  const [sections, setSections] = useState<LyricSection[]>([])
  const [arrangement, setArrangement] = useState<string[]>([])
  const [followArrangement, setFollowArrangement] = useState(true)
  const [creatorProfile, setCreatorProfile] = useState<PublicCreatorProfile | null>(null)
  const [suggestions, setSuggestions] = useState<SongEditSuggestion[]>([])
  const [suggestionAuthors, setSuggestionAuthors] = useState<Record<string, PublicCreatorProfile>>({})
  const [chordPro, setChordPro] = useState<string>('')
  const [chordBaseKey, setChordBaseKey] = useState<string>('C')
  const [displayKey, setDisplayKey] = useState<string>('C')
  const [activeTab, setActiveTab] = useState<SongTab>('lyrics')
  const [lyricsExpanded, setLyricsExpanded] = useState(false)
  const [isFavourite, setIsFavourite] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [toast, setToast] = useState<string | null>(null)

  // Action Modals
  const [editMetaModal, setEditMetaModal] = useState(false)
  const [workspaceModal, setWorkspaceModal] = useState(false)
  const [collectionModal, setCollectionModal] = useState(false)
  const [suggestModal, setSuggestModal] = useState(false)
  const [reportModalOpen, setReportModalOpen] = useState(false)
  const [shareModalOpen, setShareModalOpen] = useState(false)
  const [artworkModalOpen, setArtworkModalOpen] = useState(false)
  const [selectedInstrument, setSelectedInstrument] = useState<string>('Guitar')
  const [coverImgError, setCoverImgError] = useState(false)
  const [uploadingCover, setUploadingCover] = useState(false)
  const [coverCropFile, setCoverCropFile] = useState<File | null>(null)
  const [coverAttribution, setCoverAttribution] = useState('')
  const [familyVersions, setFamilyVersions] = useState<OrganizedSongVersion[]>([])
  const [touchStartX, setTouchStartX] = useState<number | null>(null)

  useEffect(() => {
    setLyricsExpanded(false)
  }, [id, activeVersionParam])
  const [submittingReview, setSubmittingReview] = useState(false)
  const [duplicateModalOpen, setDuplicateModalOpen] = useState(false)
  const [dupMode, setDupMode] = useState<'variant' | 'remix'>('variant')
  const [dupVersionLabel, setDupVersionLabel] = useState('')
  const [dupTitle, setDupTitle] = useState('')
  const [dupKey, setDupKey] = useState('C')
  const [dupBpm, setDupBpm] = useState('')
  const [dupTimeSig, setDupTimeSig] = useState('4/4')
  const [dupChangedAspects, setDupChangedAspects] = useState<string[]>(['Key', 'Chords'])
  const [newVersionModalOpen, setNewVersionModalOpen] = useState(false)
  const [newVerLabel, setNewVerLabel] = useState('')
  const [newVerNotes, setNewVerNotes] = useState('')
  const [newVerKey, setNewVerKey] = useState('C')
  const [newVerBpm, setNewVerBpm] = useState('')
  const [newVerAspects, setNewVerAspects] = useState<string[]>(['Lyrics', 'Chords'])
  const [addMusicalVerOpen, setAddMusicalVerOpen] = useState(false)
  const [mvLabel, setMvLabel] = useState('')
  const [mvKey, setMvKey] = useState('C')
  const [mvBpm, setMvBpm] = useState('72')
  const [mvTimeSig, setMvTimeSig] = useState('4/4')
  const [deletionModalOpen, setDeletionModalOpen] = useState(false)
  const [deletionReason, setDeletionReason] = useState('')
  const [mvLanguage, setMvLanguage] = useState('English')
  const [mvLyrics, setMvLyrics] = useState('')
  const [mvChords, setMvChords] = useState('')
  const [mvNotes, setMvNotes] = useState('')

  const [metaDraft, setMetaDraft] = useState({
    title: '',
    artist_name: '',
    worship_band: '',
    original_key: 'C',
    tempo_bpm: '72',
    time_signature: '4/4',
    language: 'English',
    category_name: 'Contemporary Worship',
    bible_references: '',
    description: '',
    credits: '',
    copyright_info: '',
  })

  const [workspaces, setWorkspaces] = useState<Workspace[]>([])
  const [collections, setCollections] = useState<Collection[]>([])
  const [newCollectionTitle, setNewCollectionTitle] = useState('')
  const [suggestCategory, setSuggestCategory] = useState<SuggestionCategory>('metadata')
  const [suggestSummary, setSuggestSummary] = useState('')
  const [suggestExplanation, setSuggestExplanation] = useState('')
  const [suggestReferenceUrl, setSuggestReferenceUrl] = useState('')
  const [suggestDraft, setSuggestDraft] = useState({
    title: '',
    artist_name: '',
    worship_band: '',
    original_key: 'C',
    tempo_bpm: '',
    category_name: '',
    bible_references: '',
    youtube_url: '',
    lyrics_text: '',
    chord_pro_text: '',
  })
  const [reviewNotes, setReviewNotes] = useState<Record<string, string>>({})
  const [reviewingId, setReviewingId] = useState<string | null>(null)
  const [actionBusy, setActionBusy] = useState(false)

  const showToast = (msg: string) => {
    setToast(msg)
    setTimeout(() => setToast((cur) => (cur === msg ? null : cur)), 3500)
  }

  const userId = user?.id

  const loadSong = useCallback(async (silent = false) => {
    if (!id) {
      setLoading(false)
      return
    }
    if (!silent) {
      setLoading(true)
    }
    setError(null)
    try {
      const detail = await getSongDetailUnified(id, userId, { versionId: activeVersionParam })
      if (!detail.song) {
        setSong(null)
        setCanonicalEntry(null)
        setSelectedVersion(null)
        setLoading(false)
        return
      }
      const s = detail.song
      setSong(s)
      setCanonicalEntry(detail.canonicalEntry)
      setSelectedVersion(detail.selectedVersion)
      setSections(detail.sections)
      setArrangement(detail.arrangement)
      setChordPro(detail.chordPro)
      setChordBaseKey(detail.chordKey)
      setDisplayKey(detail.selectedVersion?.musicalKey || detail.chordKey || s.original_key || 'C')
      setMetaDraft({
        title: s.title,
        artist_name: s.artist_name,
        worship_band: s.worship_band,
        original_key: s.original_key || 'C',
        tempo_bpm: s.tempo_bpm ? String(s.tempo_bpm) : '',
        time_signature: s.time_signature || '4/4',
        language: s.language || 'English',
        category_name: s.category_name || 'Contemporary Worship',
        bible_references: s.bible_references || '',
        description: s.description || '',
        credits: s.credits || '',
        copyright_info: s.copyright_info || '',
      })

      const favs = await getFavouriteSongIds(user?.id)
      setIsFavourite(favs.has(s.id))

      const allAccessible = await listSongsUnified(user?.id)
      const organizedFamily = organizeSongFamilyVersions({
        currentSong: s,
        allSongs: allAccessible,
        userId: user?.id,
      })
      setFamilyVersions(organizedFamily)

      const isUuidSong = /^[0-9a-f-]{36}$/i.test(s.id)
      setCoverImgError(false)
      setCoverAttribution(s.cover_attribution || '')
      if (s.created_by) {
        const creators = await fetchPublicCreatorsMap([s.created_by])
        setCreatorProfile(creators[s.created_by] ?? null)
      } else {
        setCreatorProfile(null)
      }

      const reviewerIds = organizedFamily
        .map((v) => v.meta.reviewerId)
        .filter((rid): rid is string => Boolean(rid))

      if (user && isUuidSong) {
        const sugList = await fetchSongSuggestions(s.id)
        setSuggestions(sugList)
        const peopleIds = Array.from(
          new Set([
            ...sugList.map((item) => item.suggested_by).filter((cid): cid is string => Boolean(cid)),
            ...sugList.map((item) => item.reviewer_id).filter((cid): cid is string => Boolean(cid)),
            ...reviewerIds,
          ])
        )
        if (peopleIds.length > 0) {
          setSuggestionAuthors(await fetchPublicCreatorsMap(peopleIds))
        }
      } else {
        setSuggestions([])
        if (reviewerIds.length > 0) {
          setSuggestionAuthors(await fetchPublicCreatorsMap(Array.from(new Set(reviewerIds))))
        }
      }
    } catch (err) {
      setError(getSupabaseErrorMessage(err, 'Unable to load song details.'))
    } finally {
      setLoading(false)
    }
  }, [id, userId, activeVersionParam])

  useEffect(() => {
    void loadSong()
    const onProfileUpdated = () => {
      void loadSong(true)
    }
    window.addEventListener('lc-profile-updated', onProfileUpdated)
    return () => {
      window.removeEventListener('lc-profile-updated', onProfileUpdated)
    }
  }, [loadSong])

  const isDbSong = Boolean(song && /^[0-9a-f-]{36}$/i.test(song.id))
  const isOwnerStewardedSong = Boolean(
    song && (!song.created_by || creatorProfile?.username === 'ashlon-braganca')
  )
  // Matches DB trigger protect_song_governance(): non-Owners cannot directly overwrite Owner/unattributed platform songs
  const canEditSong = Boolean(
    song &&
      user &&
      !isSuspended &&
      (isPlatformOwner ||
        (!isOwnerStewardedSong && (song.created_by === user.id || isPlatformAdmin)))
  )
  const canRequestSongDeletion = Boolean(
    song &&
      user &&
      !isSuspended &&
      isDbSong &&
      (isPlatformOwner || (!isOwnerStewardedSong && (song.created_by === user.id || isPlatformAdmin)))
  )
  const canEditActiveVersion = Boolean(
    canEditSong ||
      (selectedVersion && user && !isSuspended && selectedVersion.createdBy === user.id)
  )

  const toggleFavourite = async () => {
    if (!song) return
    const next = await toggleFavouriteSongUnified(song.id, user?.id)
    setIsFavourite(next)
    showToast(next ? 'Saved to favourites.' : 'Removed from favourites.')
  }

  const handleCoverUpload = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file || !song || !user || !canEditSong) return
    setCoverCropFile(file)
  }

  const handleApplyQuickCroppedCover = async (croppedFile: File) => {
    if (!song || !user || !canEditSong) return
    setCoverCropFile(null)
    setUploadingCover(true)
    try {
      const updated = await uploadSongCoverImage(song, croppedFile, user.id, coverAttribution)
      setSong(updated)
      setCoverImgError(false)
      showToast('Cropped song cover artwork updated.')
    } catch (err) {
      showToast(getSupabaseErrorMessage(err, 'Could not upload cover artwork.'))
    } finally {
      setUploadingCover(false)
    }
  }

  const handleCoverRemove = async () => {
    if (!song || !user || !canEditSong) return
    setUploadingCover(true)
    try {
      const updated = await removeSongCoverImage(song, user.id)
      setSong(updated)
      setCoverAttribution('')
      setCoverImgError(false)
      setArtworkModalOpen(false)
      showToast('Song cover artwork removed.')
    } catch (err) {
      showToast(getSupabaseErrorMessage(err, 'Could not remove cover artwork.'))
    } finally {
      setUploadingCover(false)
    }
  }

  const handleSelectArtworkUrl = async (
    url: string,
    attribution: string,
    preservedFields?: Partial<Pick<Song, 'youtube_url' | 'youtube_videos'>>
  ) => {
    if (!song || !user || !canEditSong) return
    setUploadingCover(true)
    try {
      const baseSong: Song = preservedFields ? { ...song, ...preservedFields } : song
      const updated = await updateSongDetailsUnified(
        baseSong,
        {
          cover_url: url,
          cover_attribution: attribution.trim(),
        },
        user.id
      )
      setSong((prev) =>
        prev
          ? {
              ...prev,
              ...(preservedFields ?? {}),
              cover_url: updated.cover_url,
              cover_attribution: updated.cover_attribution,
              updated_at: updated.updated_at,
            }
          : updated
      )
      setCoverAttribution(updated.cover_attribution || '')
      setCoverImgError(false)
      setArtworkModalOpen(false)
      showToast('Song cover artwork updated.')
    } catch (err) {
      showToast(getSupabaseErrorMessage(err, 'Could not update song artwork.'))
      throw err
    } finally {
      setUploadingCover(false)
    }
  }

  const handleUploadCroppedArtwork = async (file: File, attribution: string) => {
    if (!song || !user || !canEditSong) return
    setUploadingCover(true)
    try {
      const updated = await uploadSongCoverImage(song, file, user.id, attribution)
      setSong(updated)
      setCoverAttribution(updated.cover_attribution || '')
      setCoverImgError(false)
      setArtworkModalOpen(false)
      showToast('Cropped song cover artwork uploaded.')
    } catch (err) {
      showToast(getSupabaseErrorMessage(err, 'Could not upload cover artwork. Existing artwork preserved.'))
      throw err
    } finally {
      setUploadingCover(false)
    }
  }

  const handleTransposeStep = (delta: -1 | 1) => {
    const cleanRoot = normalizeKeySignature(displayKey)
    const enharmonicMap: Record<string, string> = {
      'C#': 'Db',
      'D#': 'Eb',
      'F#': 'Gb',
      'G#': 'Ab',
      'A#': 'Bb',
      Dbm: 'C#m',
      Ebm: 'Ebm',
      'D#m': 'Ebm',
      Gbm: 'F#m',
      Abm: 'G#m',
      'A#m': 'Bbm',
    }
    const normalizedForPool = enharmonicMap[cleanRoot] ?? cleanRoot
    const isMinor = normalizedForPool.endsWith('m')
    const pool = isMinor ? MINOR_KEY_OPTIONS.map((k) => k.value) : ALL_MUSICAL_KEYS
    const idx = pool.indexOf(normalizedForPool)
    const cur = idx === -1 ? 0 : idx
    const next = pool[(cur + delta + pool.length) % pool.length]
    setDisplayKey(next)
  }

  const handleSaveMetadata = async (e: FormEvent) => {
    e.preventDefault()
    if (!song || actionBusy) return
    const titleCheck = validateRequiredText(metaDraft.title, 'Song title', { minLength: 1, maxLength: 160 })
    if (!titleCheck.ok) {
      showToast(titleCheck.error || 'Song title is required.')
      return
    }
    const bpmCheck = validateNumericRange(metaDraft.tempo_bpm, 'Tempo (BPM)', 20, 300, { optional: true })
    if (!bpmCheck.ok) {
      showToast(bpmCheck.error || 'Tempo (BPM) must be between 20 and 300.')
      return
    }
    setActionBusy(true)
    try {
      const updated = await updateSongDetailsUnified(song, {
        title: titleCheck.value,
        artist_name: metaDraft.artist_name.trim(),
        worship_band: metaDraft.worship_band.trim(),
        original_key: metaDraft.original_key,
        tempo_bpm: bpmCheck.value,
        time_signature: metaDraft.time_signature,
        language: metaDraft.language,
        category_name: metaDraft.category_name,
        bible_references: metaDraft.bible_references.trim(),
        description: metaDraft.description.trim(),
        credits: metaDraft.credits.trim(),
        copyright_info: metaDraft.copyright_info.trim(),
        cover_attribution: coverAttribution.trim(),
      }, user?.id)
      setSong(updated)
      setDisplayKey(updated.original_key || 'C')
      setEditMetaModal(false)
      showToast('Song details & musical key updated.')
    } catch (err) {
      showToast(getSupabaseErrorMessage(err, 'Could not update song details.'))
    } finally {
      setActionBusy(false)
    }
  }

  const openDuplicateDialog = () => {
    if (!song) return
    if (!user) {
      showToast('Please sign in to save a duplicate copy to your library.')
      navigate('/auth')
      return
    }
    setDupMode('variant')
    setDupVersionLabel(`${displayKey || song.original_key || 'C'} Worship Arrangement`)
    setDupTitle(`${song.title} (Remix)`)
    setDupKey(displayKey || song.original_key || 'C')
    setDupBpm(song.tempo_bpm ? String(song.tempo_bpm) : '')
    setDupTimeSig(song.time_signature || '4/4')
    setDupChangedAspects(['Key', 'Chords'])
    setDuplicateModalOpen(true)
  }

  const toggleDupAspect = (aspect: string) => {
    setDupChangedAspects((prev) =>
      prev.includes(aspect) ? prev.filter((a) => a !== aspect) : [...prev, aspect]
    )
  }

  const handleDuplicateSong = async (e?: FormEvent) => {
    if (e) e.preventDefault()
    if (!song || !user) return
    setActionBusy(true)
    try {
      const songMeta = parseSongVariantMeta(song)
      const rootOriginalId =
        songMeta.kind === 'variant' && songMeta.parentSongId ? songMeta.parentSongId : song.id
      const parsedBpm = dupBpm.trim() ? Number(dupBpm.trim()) : song.tempo_bpm
      const safeBpm =
        parsedBpm && Number.isFinite(parsedBpm) && parsedBpm > 20 && parsedBpm < 300
          ? Math.round(parsedBpm)
          : song.tempo_bpm

      const lyricsText = sections.map((s) => `[${s.section_label}]\n${s.content}`).join('\n\n')
      const cleanLabel = dupVersionLabel.trim() || `${dupKey} Arrangement`

      const autoAspects = new Set<string>(dupMode === 'variant' ? dupChangedAspects : [])
      if (dupMode === 'variant') {
        if (dupKey !== (song.original_key || 'C')) autoAspects.add(`Key ${dupKey}`)
        if (safeBpm && safeBpm !== song.tempo_bpm) autoAspects.add(`${safeBpm} BPM`)
        if (dupTimeSig !== (song.time_signature || '4/4')) autoAspects.add(`Time ${dupTimeSig}`)
      }

      const nextTags = encodeSongVariantTags(song.occasion_tags, {
        kind: dupMode,
        parentSongId: dupMode === 'variant' ? rootOriginalId : null,
        remixOfId: dupMode === 'remix' ? song.id : null,
        versionLabel: dupMode === 'variant' ? cleanLabel : 'Remix',
        changedAspects: dupMode === 'variant' ? Array.from(autoAspects) : [],
        reviewPending: false,
      })

      const targetTitle =
        dupMode === 'variant'
          ? `${song.title} (${cleanLabel})`
          : dupTitle.trim() || `${song.title} (Remix)`

      const duplicated = await createSongUnified(
        {
          title: targetTitle,
          artist_name: song.artist_name,
          worship_band: song.worship_band,
          original_key: dupKey || displayKey || song.original_key,
          tempo_bpm: safeBpm,
          time_signature: dupTimeSig || song.time_signature,
          language: song.language,
          category_name: song.category_name,
          bible_references: song.bible_references,
          description: song.description,
          cover_url: song.cover_url,
          cover_attribution: song.cover_attribution,
          youtube_url: song.youtube_url,
          lyricsText,
          chordProText: chordPro,
          credits:
            dupMode === 'remix'
              ? `${song.credits ? `${song.credits} • ` : ''}Remix / adaptation based on "${song.title}"`
              : song.credits,
          copyright_info: song.copyright_info,
          is_public: false,
          moderation_status: 'unpublished',
          occasion_tags: nextTags,
        },
        user.id
      )
      setDuplicateModalOpen(false)
      setWorkspaceModal(false)
      showToast('Saved privately to your library. Submit for review anytime to publish publicly.')
      navigate(`/songs/${duplicated.slug}`)
    } catch (err) {
      showToast(getSupabaseErrorMessage(err, 'Could not duplicate song.'))
    } finally {
      setActionBusy(false)
    }
  }

  const handleSubmitForReview = async (noteOverride?: string) => {
    if (!song || !user || submittingReview) return
    setSubmittingReview(true)
    try {
      const updated = await submitPrivateSongForReview(song, user.id, noteOverride)
      setSong(updated)
      const curMeta = parseSongVariantMeta(song)
      showToast(
        curMeta.reviewStatus === 'pending_review'
          ? 'Updated pending submission in-place for reviewers.'
          : 'Sent for admin review. Once approved, it will appear in the public library.'
      )
    } catch (err) {
      showToast(getSupabaseErrorMessage(err, 'Could not submit song for review.'))
    } finally {
      setSubmittingReview(false)
    }
  }

  const openAddMusicalVersionDialog = () => {
    if (!song || !user) {
      showToast('Please sign in to add a musical version.')
      navigate('/auth')
      return
    }
    setMvKey(displayKey || selectedVersion?.musicalKey || song.original_key || 'C')
    setMvBpm(String(selectedVersion?.tempoBpm ?? song.tempo_bpm ?? 72))
    setMvTimeSig(selectedVersion?.timeSignature || song.time_signature || '4/4')
    setMvLanguage(selectedVersion?.language || song.language || 'English')
    setMvLabel('')
    setMvLyrics(sections.map((s) => `[${s.section_label}]\n${s.content}`).join('\n\n'))
    setMvChords(chordPro)
    setMvNotes('')
    setAddMusicalVerOpen(true)
  }

  const handleSaveMusicalVersion = async (e: FormEvent) => {
    e.preventDefault()
    if (!song || !user || actionBusy) return
    const bpmCheck = validateNumericRange(mvBpm, 'Tempo (BPM)', 20, 300, { optional: true })
    if (!bpmCheck.ok) {
      showToast(bpmCheck.error || 'Tempo (BPM) must be between 20 and 300.')
      return
    }
    setActionBusy(true)
    try {
      const targetCanon = canonicalEntry?.canonicalSong ?? song
      const canPublishDirectly = Boolean(isPlatformAdmin || targetCanon.created_by === user.id)
      const created = await addMusicalVersionUnified({
        canonicalSong: targetCanon,
        versionLabel:
          mvLabel.trim() || `Key ${mvKey}${bpmCheck.value ? ` · ${bpmCheck.value} BPM` : ''}`,
        musicalKey: mvKey,
        tempoBpm: bpmCheck.value,
        timeSignature: mvTimeSig,
        language: mvLanguage,
        lyricsText: mvLyrics,
        chordProText: mvChords,
        notes: mvNotes,
        existingVersions: canonicalEntry?.versions ?? [],
        userId: user.id,
        isPublic: canPublishDirectly,
      })
      setAddMusicalVerOpen(false)
      setSearchParams({ version: created.id })
      await loadSong(true)
      showToast(`Added musical version (${mvKey}${bpmCheck.value ? ` · ${bpmCheck.value} BPM` : ''}) to "${targetCanon.title}".`)
    } catch (err) {
      showToast(getSupabaseErrorMessage(err, 'Could not add musical version.'))
    } finally {
      setActionBusy(false)
    }
  }

  const handleRemoveMusicalVersion = async (ver: SongMusicalVersion) => {
    if (!user || actionBusy) return
    setActionBusy(true)
    try {
      await removeMusicalVersionUnified({
        version: ver,
        userId: user.id,
        isAdmin: isPlatformAdmin,
      })
      if (selectedVersion?.id === ver.id) {
        setSearchParams({})
      }
      await loadSong(true)
      showToast(`Removed musical version "${ver.versionLabel}".`)
    } catch (err) {
      showToast(getSupabaseErrorMessage(err, 'Could not remove musical version.'))
    } finally {
      setActionBusy(false)
    }
  }

  const handleSetUserDefaultVersion = async (ver: SongMusicalVersion) => {
    if (!user || !song || actionBusy) return
    setActionBusy(true)
    try {
      const targetCanon = canonicalEntry?.canonicalSong ?? song
      await setUserDefaultSongVersion(targetCanon.id, ver.id, user.id)
      setSearchParams({ version: ver.id }, { replace: true })
      await loadSong(true)
      showToast(`Set Key ${ver.musicalKey}${ver.tempoBpm ? ` · ${ver.tempoBpm} BPM` : ''} as your default version.`)
    } catch (err) {
      showToast(getSupabaseErrorMessage(err, 'Could not save default version preference.'))
    } finally {
      setActionBusy(false)
    }
  }

  const handlePromoteCanonicalDefault = async (ver: SongMusicalVersion) => {
    if (!user || !song || actionBusy) return
    setActionBusy(true)
    try {
      const targetCanon = canonicalEntry?.canonicalSong ?? song
      await promoteCanonicalDefaultVersionUnified({
        canonicalSong: targetCanon,
        version: ver,
        userId: user.id,
      })
      setSearchParams({ version: ver.id }, { replace: true })
      await loadSong(true)
      showToast(`Promoted Key ${ver.musicalKey}${ver.tempoBpm ? ` · ${ver.tempoBpm} BPM` : ''} as the canonical default.`)
    } catch (err) {
      showToast(getSupabaseErrorMessage(err, 'Could not update canonical default version.'))
    } finally {
      setActionBusy(false)
    }
  }

  const openNewVersionDialog = () => {
    if (!song || !user) return
    const curMeta = parseSongVariantMeta(song)
    const nextNum = Math.max(2, curMeta.versionNumber + 1)
    setNewVerLabel(`v${nextNum} Worship Revision`)
    setNewVerNotes('')
    setNewVerKey(displayKey || song.original_key || 'C')
    setNewVerBpm(song.tempo_bpm ? String(song.tempo_bpm) : '')
    setNewVerAspects(['Lyrics', 'Chords'])
    setNewVersionModalOpen(true)
  }

  const handleSubmitNewVersion = async (e: FormEvent) => {
    e.preventDefault()
    if (!song || !user || actionBusy) return
    const labelCheck = validateRequiredText(newVerLabel, 'Version label', { minLength: 2, maxLength: 60 })
    if (!labelCheck.ok) {
      showToast(labelCheck.error || 'Version label is required.')
      return
    }
    setActionBusy(true)
    try {
      const parsedBpm = newVerBpm.trim() ? Number(newVerBpm.trim()) : song.tempo_bpm
      const safeBpm =
        parsedBpm && Number.isFinite(parsedBpm) && parsedBpm > 20 && parsedBpm < 300
          ? Math.round(parsedBpm)
          : song.tempo_bpm
      const lyricsText = sections.map((s) => `[${s.section_label}]\n${s.content}`).join('\n\n')
      const created = await submitNewLinkedSongVersion({
        baseSong: song,
        lyricsText,
        chordProText: chordPro,
        versionLabel: labelCheck.value,
        changedAspects: newVerAspects,
        summaryNote: newVerNotes,
        key: newVerKey || song.original_key,
        tempoBpm: safeBpm,
        userId: user.id,
      })
      setNewVersionModalOpen(false)
      showToast(`Submitted linked version "${labelCheck.value}" for review without withdrawing original.`)
      navigate(`/songs/${created.slug}`)
    } catch (err) {
      showToast(getSupabaseErrorMessage(err, 'Could not submit linked new version.'))
    } finally {
      setActionBusy(false)
    }
  }

  const openWorkspacePicker = async () => {
    setWorkspaceModal(true)
    if (!supabase || !user) return
    const { data } = await supabase.from('workspaces').select('*').eq('is_archived', false).order('name')
    if (data) setWorkspaces(data as Workspace[])
  }

  const handleAddSongToWorkspace = async (ws: Workspace) => {
    if (!song) return
    if (!user) {
      showToast('Please sign in to add songs to a workspace.')
      navigate('/auth')
      return
    }
    setActionBusy(true)
    try {
      const lyricsText = sections.map((s) => `[${s.section_label}]\n${s.content}`).join('\n\n')
      const created = await createSongUnified(
        {
          title: song.title,
          artist_name: song.artist_name,
          worship_band: song.worship_band,
          original_key: displayKey || song.original_key,
          tempo_bpm: song.tempo_bpm,
          time_signature: song.time_signature,
          language: song.language,
          category_name: song.category_name,
          bible_references: song.bible_references,
          description: song.description,
          cover_url: song.cover_url,
          cover_attribution: song.cover_attribution,
          youtube_url: song.youtube_url,
          lyricsText,
          chordProText: chordPro,
          credits: song.credits,
          copyright_info: song.copyright_info,
          is_public: false,
          moderation_status: 'unpublished',
          workspace_id: ws.id,
          occasion_tags: song.occasion_tags,
          mood_tags: song.mood_tags,
        },
        user.id
      )
      setWorkspaceModal(false)
      showToast(`Added "${song.title}" to workspace "${ws.name}".`)
      navigate(`/songs/${created.slug}`)
    } catch (err) {
      showToast(getSupabaseErrorMessage(err, `Could not add song to "${ws.name}".`))
    } finally {
      setActionBusy(false)
    }
  }

  const openCollectionPicker = async () => {
    setCollectionModal(true)
    setCollections(await listCollectionsUnified(user?.id))
  }

  const handleAddToCollection = async (collectionId: string) => {
    if (!song) return
    setActionBusy(true)
    try {
      if (supabase && user) {
        const { error: colErr } = await supabase.from('collection_songs').insert({
          collection_id: collectionId,
          song_id: song.id,
          chosen_key: displayKey,
          added_by: user.id,
        })
        if (colErr) throw colErr
      }
      setCollectionModal(false)
      showToast('Added song to Worship Collection.')
    } catch (err) {
      showToast(getSupabaseErrorMessage(err, 'Could not add to collection.'))
    } finally {
      setActionBusy(false)
    }
  }

  const handleCreateCollectionAndAdd = async (e: FormEvent) => {
    e.preventDefault()
    if (!newCollectionTitle.trim()) return
    setActionBusy(true)
    try {
      const col = await createLocalOrCloudCollection(newCollectionTitle, 'Sunday Worship', user?.id)
      setNewCollectionTitle('')
      await handleAddToCollection(col.id)
    } catch (err) {
      showToast(getSupabaseErrorMessage(err, 'Could not create collection.'))
      setActionBusy(false)
    }
  }

  const inferSectionType = (label: string): string => {
    const l = label.toLowerCase()
    if (l.includes('pre-chorus') || l.includes('pre chorus')) return 'pre_chorus'
    if (l.includes('chorus') || l.includes('refrain')) return 'chorus'
    if (l.includes('bridge')) return 'bridge'
    if (l.includes('intro')) return 'intro'
    if (l.includes('outro')) return 'outro'
    if (l.includes('tag')) return 'tag'
    if (l.includes('ending')) return 'ending'
    if (l.includes('interlude')) return 'interlude'
    return 'verse'
  }

  const openSuggestModal = (category: SuggestionCategory = 'metadata') => {
    if (!song) return
    const currentLyrics = sections.map((s) => `[${s.section_label}]\n${s.content}`).join('\n\n')
    setSuggestCategory(category)
    setSuggestSummary('')
    setSuggestExplanation('')
    setSuggestReferenceUrl('')
    setSuggestDraft({
      title: song.title,
      artist_name: song.artist_name,
      worship_band: song.worship_band,
      original_key: song.original_key || 'C',
      tempo_bpm: song.tempo_bpm ? String(song.tempo_bpm) : '',
      category_name: song.category_name,
      bible_references: song.bible_references || '',
      youtube_url: song.youtube_url || '',
      lyrics_text: currentLyrics,
      chord_pro_text: chordPro,
    })
    setSuggestModal(true)
  }

  const handleSuggestEdit = async (e: FormEvent) => {
    e.preventDefault()
    if (!song || !user || isSuspended) return
    setActionBusy(true)
    try {
      const currentLyrics = sections.map((s) => `[${s.section_label}]\n${s.content}`).join('\n\n')
      let originalValue: Record<string, unknown> = {}
      let proposedValue: Record<string, unknown> = {}

      if (suggestCategory === 'lyrics') {
        const blocks = parseLyricsToBlocks(suggestDraft.lyrics_text)
        originalValue = { lyrics_text: currentLyrics }
        proposedValue = {
          lyrics_text: suggestDraft.lyrics_text.trim(),
          sections: blocks.map((b) => ({
            section_type: inferSectionType(b.label),
            section_label: b.label,
            content: b.lines.join('\n'),
          })),
        }
      } else if (suggestCategory === 'chords') {
        originalValue = { chord_pro_text: chordPro, original_key: song.original_key }
        proposedValue = {
          chord_pro_text: suggestDraft.chord_pro_text.trim(),
          original_key: suggestDraft.original_key,
        }
      } else if (suggestCategory === 'links') {
        originalValue = { youtube_url: song.youtube_url }
        proposedValue = { youtube_url: suggestDraft.youtube_url.trim() }
      } else if (suggestCategory === 'artist') {
        originalValue = { artist_name: song.artist_name, worship_band: song.worship_band }
        proposedValue = {
          artist_name: suggestDraft.artist_name.trim(),
          worship_band: suggestDraft.worship_band.trim(),
        }
      } else if (suggestCategory === 'title') {
        originalValue = { title: song.title }
        proposedValue = { title: suggestDraft.title.trim() }
      } else if (suggestCategory === 'category') {
        originalValue = { category_name: song.category_name }
        proposedValue = { category_name: suggestDraft.category_name.trim() }
      } else {
        originalValue = {
          original_key: song.original_key,
          tempo_bpm: song.tempo_bpm,
          bible_references: song.bible_references,
        }
        proposedValue = {
          original_key: suggestDraft.original_key,
          tempo_bpm: suggestDraft.tempo_bpm.trim() ? Number(suggestDraft.tempo_bpm) : null,
          bible_references: suggestDraft.bible_references.trim(),
        }
      }

      const res = await submitSongSuggestion({
        songId: song.id,
        suggestedBy: user.id,
        category: suggestCategory,
        summary: suggestSummary,
        originalValue,
        proposedValue,
        explanation: suggestExplanation,
        referenceUrl: suggestReferenceUrl,
      })

      if (res.error) {
        showToast(res.error)
      } else {
        setSuggestModal(false)
        setSuggestSummary('')
        setSuggestExplanation('')
        setSuggestReferenceUrl('')
        setSuggestions(await fetchSongSuggestions(song.id))
        showToast('Edit suggestion sent for creator review.')
      }
    } catch (err) {
      showToast(getSupabaseErrorMessage(err, 'Could not submit suggestion.'))
    } finally {
      setActionBusy(false)
    }
  }

  const handleReviewSuggestion = async (suggestionId: string, decision: 'accepted' | 'rejected') => {
    const note = reviewNotes[suggestionId] || ''
    setReviewingId(suggestionId)
    const res = await reviewSongSuggestion(suggestionId, decision, note)
    setReviewingId(null)
    if (res.error) {
      showToast(res.error)
      return
    }
    setSuggestions((prev) =>
      prev.map((s) =>
        s.id === suggestionId
          ? {
              ...s,
              status: decision,
              moderation_note: note || s.moderation_note,
              reviewer_id: userId ?? s.reviewer_id,
              decided_at: new Date().toISOString(),
            }
          : s
      )
    )
    showToast(
      decision === 'accepted'
        ? 'Suggestion accepted and applied safely.'
        : 'Suggestion rejected and logged.'
    )
    if (decision === 'accepted') {
      await loadSong(true)
    }
  }

  const handleDownload = (format: 'txt' | 'cho') => {
    if (!song) return
    let content = ''
    if (format === 'cho' && chordPro.trim()) {
      const diff = getSemitoneDiff(chordBaseKey, displayKey)
      const baseChordText =
        followArrangement && arrangement.length > 0 && sections.length > 0
          ? expandChordProByArrangement(chordPro, sections, arrangement)
          : chordPro
      content = `{title: ${song.title}}\n{artist: ${song.artist_name}}\n{key: ${displayKey}}\n\n${transposeChordPro(
        baseChordText,
        diff,
        displayKey
      )}`
    } else {
      const ordered =
        followArrangement && arrangement.length > 0
          ? expandSongSectionsByArrangement(sections, arrangement).map((item) => item.section)
          : sections
      const body = ordered.map((s) => `[${s.section_label}]\n${s.content}`).join('\n\n')
      content = `${song.title}\n${song.artist_name}\nKey: ${displayKey}\n\n${
        body || 'No lyrics stored yet. Add licensed lyrics in LyricalChurch.'
      }`
    }
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `${song.slug || 'song'}.${format}`
    a.click()
    URL.revokeObjectURL(url)
    showToast(`Downloaded ${song.slug}.${format}`)
  }

  const handleShare = () => {
    if (!song) return
    setShareModalOpen(true)
  }

  if (loading) return <LoadingState label="Loading song details..." />
  if (error) return <ErrorState message={error} onRetry={() => void loadSong(false)} />
  if (!song) {
    return (
      <EmptyState
        title="Song not found"
        description="This worship song was not found in the catalogue."
        action={
          <Link to="/songs" className="rounded-xl bg-[#7041A5] text-white px-4 py-2 text-xs font-semibold">
            Back to Song Library
          </Link>
        }
      />
    )
  }

  return (
    <div className="max-w-5xl mx-auto space-y-6">
      <div className="flex items-center justify-between gap-3">
        <Link to="/songs" className="inline-flex items-center gap-1.5 text-xs text-[#C4A5FF] hover:underline">
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to Song Library
        </Link>
        {toast ? (
          <div className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500/15 border border-emerald-500/35 px-3 py-1.5 text-xs text-emerald-300">
            <CheckCircle2 className="h-3.5 w-3.5" />
            <span>{toast}</span>
          </div>
        ) : null}
      </div>

      <div className="lc-card relative overflow-hidden p-6 sm:p-8 space-y-6">
        {/* Top Atmospheric Artwork Background with Bottom Dissolving Gradient */}
        {song.cover_url && !coverImgError ? (
          <div className="pointer-events-none select-none absolute inset-x-0 top-0 h-72 sm:h-80 overflow-hidden">
            <img
              src={song.cover_url}
              alt=""
              aria-hidden="true"
              className="h-full w-full object-cover scale-110 blur-2xl opacity-55"
            />
            <div
              className="absolute inset-0"
              style={{
                background:
                  'linear-gradient(to bottom, rgba(16, 16, 22, 0.18) 0%, color-mix(in srgb, var(--lc-surface) 72%, transparent) 58%, var(--lc-surface) 100%)',
              }}
            />
          </div>
        ) : (
          <div
            aria-hidden="true"
            className="pointer-events-none select-none absolute inset-x-0 top-0 h-56 bg-gradient-to-b from-[#7041A5]/25 via-[#8B5CF6]/10 to-transparent"
          />
        )}

        {/* Hero Header: Artwork + Song Identity */}
        <div className="relative z-10 grid grid-cols-1 md:grid-cols-12 gap-5 lg:gap-7 items-center">
          {/* Song Cover Artwork Showcase */}
          <div className="md:col-span-4 lg:col-span-3">
            <div className="relative w-full max-w-[260px] mx-auto md:mx-0 aspect-square rounded-2xl overflow-hidden border border-[var(--lc-border)] shadow-lg bg-gradient-to-br from-[#7041A5]/65 via-[#2B194D] to-[#101014]">
              {song.cover_url && !coverImgError ? (
                <img
                  key={song.cover_url}
                  src={song.cover_url}
                  alt={`${song.title} cover artwork`}
                  onError={() => setCoverImgError(true)}
                  className="h-full w-full object-cover"
                />
              ) : (
                <div className="h-full w-full flex flex-col items-center justify-center text-[#C4A5FF]/75 gap-1.5">
                  <Music2 className="h-10 w-10" />
                  <span className="text-[10px] uppercase tracking-wider font-semibold">Worship Song</span>
                </div>
              )}
              {canEditSong ? (
                <div className="absolute bottom-2 right-2 flex items-center gap-1">
                  <button
                    type="button"
                    disabled={uploadingCover}
                    onClick={() => setArtworkModalOpen(true)}
                    title="Search, upload, crop, or replace song cover artwork"
                    className="h-7 px-2.5 rounded-lg bg-black/75 hover:bg-[#7041A5] text-white text-[10px] font-semibold inline-flex items-center gap-1 transition"
                  >
                    {uploadingCover ? <Loader2 className="h-3 w-3 animate-spin" /> : <ImagePlus className="h-3 w-3" />}
                    <span>{song.cover_url ? 'Artwork / Crop' : 'Add Cover'}</span>
                  </button>
                  <label
                    title="Quick file upload"
                    className="h-7 w-7 rounded-lg bg-black/75 hover:bg-[#7041A5] text-white inline-flex items-center justify-center cursor-pointer transition"
                  >
                    <Camera className="h-3 w-3" />
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp,image/gif"
                      disabled={uploadingCover}
                      onChange={handleCoverUpload}
                      className="hidden"
                    />
                  </label>
                  {song.cover_url ? (
                    <button
                      type="button"
                      disabled={uploadingCover}
                      onClick={handleCoverRemove}
                      title="Remove cover image"
                      aria-label="Remove cover image"
                      className="h-7 w-7 rounded-lg bg-black/75 hover:bg-red-600 text-white inline-flex items-center justify-center transition"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  ) : null}
                </div>
              ) : null}
            </div>
          </div>

          <div className="md:col-span-8 lg:col-span-9 min-w-0 space-y-2.5">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="rounded-lg bg-[#7041A5]/20 text-[#C4A5FF] px-2.5 py-0.5 font-semibold">
                {song.category_name}
              </span>
              <span className="rounded-lg border border-[var(--lc-border)] px-2.5 py-0.5">{song.language}</span>
              {song.is_public_domain ? (
                <span className="rounded-lg bg-emerald-500/15 text-emerald-400 px-2.5 py-0.5 font-medium">
                  Public Domain
                </span>
              ) : null}
            </div>
            <h1 className="text-2xl sm:text-3xl lg:text-4xl font-extrabold tracking-tight leading-tight">
              {song.title}
            </h1>
            <p className="text-sm sm:text-base text-[var(--lc-text-muted)]">
              {song.artist_name}
              {song.worship_band && song.worship_band !== song.artist_name ? ` • ${song.worship_band}` : ''}
            </p>
            {song.cover_attribution ? (
              <p className="text-[11px] text-[var(--lc-text-muted)]">Cover art: {song.cover_attribution}</p>
            ) : null}
            <div className="flex flex-wrap items-center gap-2 pt-1 text-xs">
              {creatorProfile?.username ? (
                <Link
                  to={`/creator/${creatorProfile.username}`}
                  className="inline-flex items-center gap-1.5 rounded-full border border-[var(--lc-border)] bg-[var(--lc-bg)] px-2.5 py-1 text-[#C4A5FF] hover:border-[#8B5CF6] transition"
                >
                  {creatorProfile.avatar_url ? (
                    <img
                      src={creatorProfile.avatar_url}
                      alt={creatorProfile.display_name || creatorProfile.username}
                      className="h-4 w-4 rounded-full object-cover"
                    />
                  ) : (
                    <User className="h-3.5 w-3.5" />
                  )}
                  <span>
                    {creatorProfile.username.toLowerCase() === 'ashlon-braganca'
                      ? `Owner: ${creatorProfile.display_name || 'Ashlon Bragança'} (@${creatorProfile.username})`
                      : `Shared by ${creatorProfile.display_name || creatorProfile.username}`}
                  </span>
                </Link>
              ) : song.created_by === null ? (
                <Link
                  to="/creator/ashlon-braganca"
                  className="inline-flex items-center gap-1.5 rounded-full border border-amber-400/35 bg-amber-500/10 px-2.5 py-1 text-amber-200 hover:border-amber-400 transition"
                >
                  <User className="h-3.5 w-3.5" />
                  <span>Owner: Ashlon Bragança (@ashlon-braganca)</span>
                </Link>
              ) : null}
              {song.is_public !== false && song.moderation_status !== 'hidden' && song.moderation_status !== 'removed' ? (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--lc-border)] bg-[var(--lc-bg)] px-2.5 py-1 text-[var(--lc-text-muted)]">
                  <ShieldCheck className="h-3.5 w-3.5 text-[#C4A5FF]" />
                  Platform Catalog
                </span>
              ) : null}
              {user && song.created_by === user.id ? (
                <span className="rounded-full bg-emerald-500/15 border border-emerald-500/30 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-300">
                  Your Contribution
                </span>
              ) : null}
            </div>
            {isDbSong ? (
              <div className="pt-1.5">
                <EngagementBar contentType="song" contentId={song.id} onNotify={showToast} />
              </div>
            ) : null}
          </div>
        </div>

        {/* Dedicated Clean Action Toolbar Strip */}
        <div className="relative z-10 pt-4 border-t border-[var(--lc-border)]/70 flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <Link
              to={`/studio?song=${encodeURIComponent(song.slug || song.id)}${selectedVersion ? `&version=${encodeURIComponent(selectedVersion.id)}` : ''}`}
              className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-[#7041A5] to-[#8B5CF6] text-white px-4 py-2 text-xs font-semibold shadow"
            >
              <Presentation className="h-4 w-4" />
              Open in Presentation Studio
            </Link>

            {user && !isSuspended ? (
              <button
                type="button"
                onClick={openAddMusicalVersionDialog}
                className="inline-flex items-center gap-1.5 rounded-xl border border-[#8B5CF6]/45 bg-[#7041A5]/15 hover:bg-[#7041A5]/30 px-3 py-2 text-xs font-semibold text-[#C4A5FF]"
              >
                <GitBranch className="h-3.5 w-3.5" />
                + Musical Version
              </button>
            ) : null}

            {canEditSong ? (
              <button
                type="button"
                onClick={() => setEditMetaModal(true)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--lc-border)] hover:border-[#8B5CF6] px-3 py-2 text-xs font-semibold"
              >
                <Settings2 className="h-3.5 w-3.5" />
                Edit Song Info / Key
              </button>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={toggleFavourite}
              className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-semibold transition ${
                isFavourite
                  ? 'border-pink-500/40 bg-pink-500/15 text-pink-300'
                  : 'border-[var(--lc-border)] hover:border-[#8B5CF6]'
              }`}
            >
              <Heart className={`h-3.5 w-3.5 ${isFavourite ? 'fill-current' : ''}`} />
              {isFavourite ? 'Saved' : 'Favourite'}
            </button>

            <button
              type="button"
              onClick={openWorkspacePicker}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--lc-border)] hover:border-[#8B5CF6] px-3 py-2 text-xs font-semibold"
            >
              <FolderPlus className="h-3.5 w-3.5" />
              Workspace
            </button>

            <button
              type="button"
              onClick={openCollectionPicker}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--lc-border)] hover:border-[#8B5CF6] px-3 py-2 text-xs font-semibold"
            >
              <ListPlus className="h-3.5 w-3.5" />
              Collection
            </button>

            <button
              type="button"
              onClick={openDuplicateDialog}
              disabled={actionBusy}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--lc-border)] hover:border-[#8B5CF6] px-3 py-2 text-xs font-semibold"
            >
              <Copy className="h-3.5 w-3.5" />
              Duplicate
            </button>

            {user && !isSuspended && isDbSong ? (
              <button
                type="button"
                onClick={() => openSuggestModal('metadata')}
                className="inline-flex items-center gap-1.5 rounded-xl border border-[#8B5CF6]/45 bg-[#7041A5]/15 hover:bg-[#7041A5]/25 px-3 py-2 text-xs font-semibold text-[#C4A5FF]"
              >
                <MessageSquarePlus className="h-3.5 w-3.5" />
                Suggest Edit
              </button>
            ) : null}

            {user && !isSuspended && isDbSong && song.created_by !== user.id ? (
              <button
                type="button"
                onClick={() => setReportModalOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--lc-border)] hover:border-red-400/60 hover:text-red-300 px-3 py-2 text-xs font-semibold"
              >
                <Flag className="h-3.5 w-3.5" />
                Report
              </button>
            ) : null}

            {canRequestSongDeletion ? (
              <button
                type="button"
                onClick={() => {
                  setDeletionReason('')
                  setDeletionModalOpen(true)
                }}
                title="Submit a governed permanent deletion request for Owner/Superadmin review"
                className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--lc-border)] hover:border-amber-400/60 hover:text-amber-300 px-3 py-2 text-xs font-semibold"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Request Delete
              </button>
            ) : null}

            {user && !isSuspended ? (
              <button
                type="button"
                onClick={openNewVersionDialog}
                className="inline-flex items-center gap-1.5 rounded-xl border border-[#8B5CF6]/45 bg-[#7041A5]/15 hover:bg-[#7041A5]/25 px-3 py-2 text-xs font-semibold text-[#C4A5FF]"
                title="Submit a linked updated version without withdrawing the current song"
              >
                <Sparkles className="h-3.5 w-3.5" />
                New Version
              </button>
            ) : null}

            <button
              type="button"
              onClick={handleShare}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--lc-border)] hover:border-[#8B5CF6] px-3 py-2 text-xs font-semibold"
            >
              <Share2 className="h-3.5 w-3.5" />
              Share
            </button>

            <button
              type="button"
              onClick={() => handleDownload(chordPro.trim() ? 'cho' : 'txt')}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--lc-border)] hover:border-[#8B5CF6] px-3 py-2 text-xs font-semibold"
            >
              <Download className="h-3.5 w-3.5" />
              Download {chordPro.trim() ? '.cho' : '.txt'}
            </button>
          </div>
        </div>

        {/* Private Library & Review Submission Status Strip */}
        {(() => {
          const songMeta = parseSongVariantMeta(song)
          const isPrivateSong = song.is_public === false || song.moderation_status === 'unpublished'
          const reviewerProf = songMeta.reviewerId ? suggestionAuthors[songMeta.reviewerId] : undefined
          if (!isPrivateSong && !songMeta.reviewedAt && !songMeta.reviewNote) return null
          return (
            <div className="relative z-10 rounded-xl border border-amber-500/35 bg-amber-500/10 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
              <div className="space-y-1">
                <p className="font-bold text-amber-200 flex flex-wrap items-center gap-1.5">
                  <Lock className="h-3.5 w-3.5" />
                  <span>
                    {songMeta.reviewStatus === 'pending_review'
                      ? `Version ${songMeta.versionNumber} — Pending Admin Review`
                      : songMeta.reviewStatus === 'changes_requested'
                        ? `Version ${songMeta.versionNumber} — Reviewer Feedback Returned`
                        : isPrivateSong
                          ? 'Stored in Your Private Library (Not Public Yet)'
                          : `Reviewed Version v${songMeta.versionNumber} (Published)`}
                  </span>
                  {songMeta.submittedAt ? (
                    <span className="text-[10px] font-normal text-[var(--lc-text-muted)]">
                      • Submitted {new Date(songMeta.submittedAt).toLocaleDateString()}
                    </span>
                  ) : null}
                </p>
                {songMeta.reviewNote ? (
                  <p className="text-[var(--lc-text-muted)]">
                    Note: <span className="text-[var(--lc-text)]">{songMeta.reviewNote}</span>
                    {reviewerProf?.username ? ` — @${reviewerProf.username}` : ''}
                    {songMeta.reviewedAt ? ` (${new Date(songMeta.reviewedAt).toLocaleDateString()})` : ''}
                  </p>
                ) : (
                  <p className="text-[var(--lc-text-muted)]">
                    {songMeta.reviewStatus === 'pending_review'
                      ? 'Submitted for Superadmin / Admin approval. You can still update lyrics, chords, or metadata below before approval.'
                      : 'Customize lyrics, chords, key, or BPM privately. Send to review whenever ready for the public library.'}
                  </p>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {user && song.created_by === user.id && isPrivateSong ? (
                  <button
                    type="button"
                    disabled={submittingReview || isSuspended}
                    onClick={() => void handleSubmitForReview()}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#7041A5] to-[#8B5CF6] text-white px-3.5 py-2 font-semibold shadow disabled:opacity-50"
                  >
                    {submittingReview ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
                    {songMeta.reviewStatus === 'pending_review'
                      ? 'Update Pending Submission'
                      : songMeta.reviewStatus === 'changes_requested'
                        ? 'Resubmit Updated Version'
                        : 'Send to Review'}
                  </button>
                ) : null}
                {user && !isSuspended && (songMeta.reviewStatus === 'published' || songMeta.reviewStatus === 'changes_requested') ? (
                  <button
                    type="button"
                    onClick={openNewVersionDialog}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-[#8B5CF6]/55 bg-[#7041A5]/20 text-[#C4A5FF] px-3.5 py-2 font-semibold hover:bg-[#7041A5]/35"
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    Submit New Linked Version
                  </button>
                ) : null}
              </div>
            </div>
          )
        })()}

        {/* Canonical Song Musical Versions Selector (Key / BPM / Chords / Lyrics per version) */}
        {canonicalEntry && canonicalEntry.versions.length > 0 ? (
          <div
            className="relative z-10 rounded-xl border border-[#8B5CF6]/35 bg-[var(--lc-bg)]/90 p-3.5 space-y-2.5"
            aria-label="Musical Versions Selector"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2">
                <GitBranch className="h-4 w-4 text-[#C4A5FF]" />
                <span className="font-bold">
                  Musical Versions ({canonicalEntry.versions.length})
                </span>
                {selectedVersion ? (
                  <span className="rounded-full bg-[#7041A5]/25 border border-[#8B5CF6]/45 px-2 py-0.5 text-[10px] font-semibold text-[#DEC9FF]">
                    Selected: Key {selectedVersion.musicalKey}
                    {selectedVersion.tempoBpm ? ` · ${selectedVersion.tempoBpm} BPM` : ''}
                  </span>
                ) : null}
              </div>
              {user && !isSuspended ? (
                <button
                  type="button"
                  onClick={openAddMusicalVersionDialog}
                  className="inline-flex items-center gap-1 rounded-lg border border-[#8B5CF6]/45 bg-[#7041A5]/15 hover:bg-[#7041A5]/30 px-2.5 py-1 text-[11px] font-semibold text-[#C4A5FF]"
                >
                  <Plus className="h-3 w-3" /> Add Version
                </button>
              ) : null}
            </div>
            <div className="flex flex-wrap gap-2">
              {canonicalEntry.versions.map((ver) => {
                const isSel = selectedVersion?.id === ver.id
                const canRemoveVer = Boolean(
                  user &&
                    !isSuspended &&
                    !ver.isDefault &&
                    ver.sourceKind !== 'seed_variant' &&
                    (isPlatformOwner || isSuperAdmin || ver.createdBy === user.id)
                )
                const canPromoteCanonical = Boolean(
                  user &&
                    !isSuspended &&
                    ver.sourceKind === 'db_version' &&
                    !ver.isDefault &&
                    (isPlatformOwner || isSuperAdmin || canonicalEntry.canonicalSong.created_by === user.id)
                )
                return (
                  <div
                    key={ver.id}
                    className={`inline-flex items-center rounded-xl border transition ${
                      isSel
                        ? 'border-[#8B5CF6] bg-[#7041A5]/25 shadow-sm'
                        : 'border-[var(--lc-border)] bg-[var(--lc-surface)]/80 hover:border-[#8B5CF6]/60'
                    }`}
                  >
                    <button
                      type="button"
                      aria-pressed={isSel}
                      onClick={() => setSearchParams({ version: ver.id }, { replace: true })}
                      className="px-3 py-1.5 text-left text-xs space-y-0.5"
                    >
                      <div className="flex items-center gap-1.5">
                        <span className="font-bold text-white">
                          Key {ver.musicalKey}
                          {ver.tempoBpm ? ` · ${ver.tempoBpm} BPM` : ''}
                        </span>
                        {ver.isDefault ? (
                          <span className="rounded bg-emerald-500/20 px-1.5 py-0.5 text-[9px] font-bold uppercase text-emerald-300">
                            Default
                          </span>
                        ) : null}
                        {ver.isUserPreferred ? (
                          <span className="rounded bg-[#8B5CF6]/30 px-1.5 py-0.5 text-[9px] font-bold uppercase text-[#E2D2FF]">
                            Your Default
                          </span>
                        ) : null}
                        {!ver.isPublic ? (
                          <span className="rounded bg-slate-500/25 px-1.5 py-0.5 text-[9px] font-semibold text-slate-300">
                            Private
                          </span>
                        ) : null}
                      </div>
                      <p className="text-[10px] text-[var(--lc-text-muted)]">
                        {ver.versionLabel} • {ver.timeSignature} • {ver.language}
                      </p>
                    </button>
                    {user && !isSuspended && !ver.isUserPreferred ? (
                      <button
                        type="button"
                        disabled={actionBusy}
                        onClick={() => void handleSetUserDefaultVersion(ver)}
                        title="Use this version as your default whenever you open this song"
                        className="mr-1 rounded-lg border border-[#8B5CF6]/40 px-2 py-0.5 text-[10px] font-semibold text-[#C4A5FF] hover:bg-[#7041A5]/25"
                      >
                        Set My Default
                      </button>
                    ) : null}
                    {canPromoteCanonical ? (
                      <button
                        type="button"
                        disabled={actionBusy}
                        onClick={() => void handlePromoteCanonicalDefault(ver)}
                        title="Promote as canonical default version for all users"
                        className="mr-1 rounded-lg border border-emerald-500/35 px-2 py-0.5 text-[10px] font-semibold text-emerald-300 hover:bg-emerald-500/15"
                      >
                        Make Global Default
                      </button>
                    ) : null}
                    {canRemoveVer ? (
                      <button
                        type="button"
                        disabled={actionBusy}
                        onClick={() => void handleRemoveMusicalVersion(ver)}
                        title={`Remove version ${ver.versionLabel}`}
                        aria-label={`Remove version ${ver.versionLabel}`}
                        className="mr-1.5 p-1 rounded-lg text-[var(--lc-text-muted)] hover:text-red-300 hover:bg-red-500/15"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    ) : null}
                  </div>
                )
              })}
            </div>
          </div>
        ) : null}

        {/* Swipeable Alternate Versions Strip (Original pinned at front, rest grouped by changes) */}
        {familyVersions.length > 1 ? (
          (() => {
            const activeIdx = Math.max(0, familyVersions.findIndex((v) => v.song.id === song.id))
            const prevVer = activeIdx > 0 ? familyVersions[activeIdx - 1] : null
            const nextVer = activeIdx < familyVersions.length - 1 ? familyVersions[activeIdx + 1] : null
            return (
              <div
                className="relative z-10 rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)]/85 p-3.5 space-y-2.5"
                onTouchStart={(e) => setTouchStartX(e.touches[0]?.clientX ?? null)}
                onTouchEnd={(e) => {
                  if (touchStartX === null) return
                  const delta = (e.changedTouches[0]?.clientX ?? touchStartX) - touchStartX
                  setTouchStartX(null)
                  if (delta < -48 && nextVer) navigate(`/songs/${nextVer.song.slug || nextVer.song.id}`)
                  else if (delta > 48 && prevVer) navigate(`/songs/${prevVer.song.slug || prevVer.song.id}`)
                }}
              >
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="font-bold flex items-center gap-1.5">
                    <Sparkles className="h-3.5 w-3.5 text-[#C4A5FF]" />
                    Song Versions & Changes ({familyVersions.length})
                  </span>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      disabled={!prevVer}
                      onClick={() => prevVer && navigate(`/songs/${prevVer.song.slug || prevVer.song.id}`)}
                      aria-label="Previous version"
                      className="rounded-lg border border-[var(--lc-border)] p-1 disabled:opacity-35 hover:border-[#8B5CF6]"
                    >
                      <ChevronLeft className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={!nextVer}
                      onClick={() => nextVer && navigate(`/songs/${nextVer.song.slug || nextVer.song.id}`)}
                      aria-label="Next version"
                      className="rounded-lg border border-[var(--lc-border)] p-1 disabled:opacity-35 hover:border-[#8B5CF6]"
                    >
                      <ChevronRight className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
                <div className="flex gap-2.5 overflow-x-auto snap-x snap-mandatory pb-1">
                  {familyVersions.map((ver) => {
                    const isCurrent = ver.song.id === song.id
                    return (
                      <button
                        key={ver.song.id}
                        type="button"
                        onClick={() => {
                          if (!isCurrent) navigate(`/songs/${ver.song.slug || ver.song.id}`)
                        }}
                        className={`snap-start shrink-0 min-w-[185px] max-w-[240px] text-left rounded-xl border p-2.5 transition ${
                          isCurrent
                            ? 'border-[#8B5CF6] bg-[#7041A5]/20 shadow-sm'
                            : 'border-[var(--lc-border)] hover:border-[#8B5CF6]/55 bg-[var(--lc-surface)]/75'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1.5 text-[10px] font-bold uppercase tracking-wide">
                          <span className={ver.isOriginal ? 'text-emerald-300' : 'text-[#C4A5FF]'}>
                            {ver.isOriginal ? 'Original' : ver.changeGroup} • v{ver.meta.versionNumber}
                          </span>
                          {ver.isLatest ? (
                            <span className="rounded bg-emerald-500/20 px-1.5 py-0.5 text-[9px] text-emerald-300">Latest</span>
                          ) : ver.isOlderReviewed ? (
                            <span className="rounded bg-white/10 px-1.5 py-0.5 text-[9px] text-[var(--lc-text-muted)]">Older Reviewed</span>
                          ) : ver.meta.reviewStatus === 'private' ? (
                            <span className="rounded bg-slate-500/20 px-1.5 py-0.5 text-[9px] text-slate-300">Private</span>
                          ) : ver.meta.reviewStatus === 'pending_review' ? (
                            <span className="rounded bg-amber-500/20 px-1.5 py-0.5 text-[9px] text-amber-300">In Review</span>
                          ) : ver.meta.reviewStatus === 'changes_requested' ? (
                            <span className="rounded bg-rose-500/20 px-1.5 py-0.5 text-[9px] text-rose-300">Feedback</span>
                          ) : null}
                        </div>
                        <p className="text-xs font-semibold truncate mt-0.5">
                          {ver.isOriginal ? ver.song.title : ver.meta.versionLabel || ver.song.title}
                        </p>
                        <div className="flex flex-wrap gap-1 mt-1">
                          {ver.changeBadges.slice(0, 3).map((b) => (
                            <span
                              key={b}
                              className="rounded-md bg-[var(--lc-bg)] border border-[var(--lc-border)] px-1.5 py-0.5 text-[10px] text-[var(--lc-text-muted)]"
                            >
                              {b}
                            </span>
                          ))}
                        </div>
                      </button>
                    )
                  })}
                </div>
              </div>
            )
          })()
        ) : null}

        {/* Metadata */}
        <div className="relative z-10 grid grid-cols-2 sm:grid-cols-4 gap-3 pt-4 border-t border-[var(--lc-border)] text-xs">
          <div className="rounded-xl bg-[var(--lc-bg)] p-3">
            <p className="text-[var(--lc-text-muted)]">Original Key</p>
            <p className="font-bold text-sm mt-0.5">{song.original_key || '—'}</p>
          </div>
          <div className="rounded-xl bg-[var(--lc-bg)] p-3">
            <p className="text-[var(--lc-text-muted)]">Tempo</p>
            <p className="font-bold text-sm mt-0.5">{song.tempo_bpm ? `${song.tempo_bpm} BPM` : '—'}</p>
          </div>
          <div className="rounded-xl bg-[var(--lc-bg)] p-3">
            <p className="text-[var(--lc-text-muted)]">Time Signature</p>
            <p className="font-bold text-sm mt-0.5">{song.time_signature || '4/4'}</p>
          </div>
          <div className="rounded-xl bg-[var(--lc-bg)] p-3">
            <p className="text-[var(--lc-text-muted)]">Scripture</p>
            <p className="font-semibold text-xs mt-0.5 flex items-center gap-1">
              <BookOpen className="h-3.5 w-3.5 text-[#C4A5FF] shrink-0" />
              <span className="truncate">{song.bible_references || '—'}</span>
            </p>
          </div>
        </div>

        {song.description ? (
          <p className="text-sm text-[var(--lc-text-muted)] leading-relaxed">{song.description}</p>
        ) : null}

        {/* Mode Tabs + Key Transposition */}
        <div className="space-y-4 pt-2">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="inline-flex flex-wrap rounded-xl bg-[var(--lc-bg)] p-1 border border-[var(--lc-border)] gap-1">
              <button
                type="button"
                onClick={() => setActiveTab('lyrics')}
                className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${
                  activeTab === 'lyrics' ? 'bg-[#7041A5] text-white' : 'text-[var(--lc-text-muted)]'
                }`}
              >
                Lyrics
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('chords')}
                className={`rounded-lg px-3 py-1.5 text-xs font-semibold inline-flex items-center gap-1.5 ${
                  activeTab === 'chords' ? 'bg-[#7041A5] text-white' : 'text-[var(--lc-text-muted)]'
                }`}
              >
                <Guitar className="h-3.5 w-3.5" />
                Lyrics & Chords
              </button>
              {canEditActiveVersion ? (
                <>
                  <button
                    type="button"
                    onClick={() => setActiveTab('edit_lyrics')}
                    className={`rounded-lg px-3 py-1.5 text-xs font-semibold inline-flex items-center gap-1.5 ${
                      activeTab === 'edit_lyrics' ? 'bg-[#7041A5] text-white' : 'text-[var(--lc-text-muted)]'
                    }`}
                  >
                    <Edit3 className="h-3.5 w-3.5" />
                    Add / Edit Lyrics
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveTab('edit_chords')}
                    className={`rounded-lg px-3 py-1.5 text-xs font-semibold inline-flex items-center gap-1.5 ${
                      activeTab === 'edit_chords' ? 'bg-[#7041A5] text-white' : 'text-[var(--lc-text-muted)]'
                    }`}
                  >
                    <Guitar className="h-3.5 w-3.5" />
                    Add / Edit Chords
                  </button>
                </>
              ) : null}
            </div>

            {activeTab === 'chords' && chordPro.trim() ? (
              <div className="flex flex-wrap items-center gap-2">
                <div className="flex items-center gap-1.5 rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-2.5 py-1 text-xs">
                  <span className="text-[var(--lc-text-muted)]">Key:</span>
                  <button
                    type="button"
                    onClick={() => handleTransposeStep(-1)}
                    title="Transpose down 1 semitone"
                    aria-label="Transpose down 1 semitone"
                    className="p-1 rounded hover:bg-[#7041A5]/20"
                  >
                    <Minus className="h-3.5 w-3.5" />
                  </button>
                  <select
                    aria-label="Transpose target key"
                    value={displayKey}
                    onChange={(e) => setDisplayKey(e.target.value)}
                    className="bg-transparent font-bold text-[#C4A5FF] focus:outline-none"
                  >
                    <optgroup label="Major Keys" className="bg-[#191920]">
                      {MAJOR_KEY_OPTIONS.map((k) => (
                        <option key={k.value} value={k.value} className="bg-[#191920]">
                          {k.label}
                        </option>
                      ))}
                    </optgroup>
                    <optgroup label="Minor Keys" className="bg-[#191920]">
                      {MINOR_KEY_OPTIONS.map((k) => (
                        <option key={k.value} value={k.value} className="bg-[#191920]">
                          {k.label}
                        </option>
                      ))}
                    </optgroup>
                  </select>
                  <button
                    type="button"
                    onClick={() => handleTransposeStep(1)}
                    title="Transpose up 1 semitone"
                    aria-label="Transpose up 1 semitone"
                    className="p-1 rounded hover:bg-[#7041A5]/20"
                  >
                    <Plus className="h-3.5 w-3.5" />
                  </button>
                  {displayKey !== (chordBaseKey || song.original_key || 'C') ? (
                    <button
                      type="button"
                      onClick={() => setDisplayKey(chordBaseKey || song.original_key || 'C')}
                      title="Reset to original key"
                      className="ml-1 inline-flex items-center gap-1 rounded bg-[#7041A5]/25 px-1.5 py-0.5 text-[10px] font-semibold text-[#C4A5FF]"
                    >
                      <RotateCcw className="h-2.5 w-2.5" /> Reset
                    </button>
                  ) : null}
                </div>

                <div className="flex items-center gap-1.5 rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-2.5 py-1 text-xs">
                  <Guitar className="h-3.5 w-3.5 text-[#C4A5FF]" />
                  <select
                    aria-label="Worship instrument selector"
                    value={selectedInstrument}
                    onChange={(e) => setSelectedInstrument(e.target.value)}
                    className="bg-transparent font-medium focus:outline-none"
                  >
                    {WORSHIP_INSTRUMENTS.map((inst) => (
                      <option key={inst} value={inst} className="bg-[#191920]">
                        {inst}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            ) : null}
          </div>

          {arrangement.length > 0 && sections.length > 0 && (activeTab === 'lyrics' || activeTab === 'chords') ? (
            <div className="rounded-2xl border border-[#8B5CF6]/30 bg-[#7041A5]/10 px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="inline-flex items-center gap-1 font-bold text-[#C4A5FF] mr-1">
                  <ListOrdered className="h-3.5 w-3.5" />
                  Worship Order:
                </span>
                {expandSongSectionsByArrangement(sections, arrangement).map((item, idx, arr) => (
                  <span key={item.key} className="inline-flex items-center gap-1 text-[11px]">
                    <span className="rounded-md border border-[#8B5CF6]/35 bg-[var(--lc-bg)] px-2 py-0.5 font-medium text-[#C4A5FF]">
                      {item.section.section_label}
                    </span>
                    {idx < arr.length - 1 ? <span className="text-[var(--lc-text-muted)]">→</span> : null}
                  </span>
                ))}
              </div>
              <button
                type="button"
                onClick={() => setFollowArrangement((v) => !v)}
                className="rounded-lg border border-[var(--lc-border)] bg-[var(--lc-bg)] px-2.5 py-1 text-[11px] font-semibold hover:border-[#8B5CF6]"
              >
                {followArrangement ? 'Showing Arranged Order' : 'Showing Unique Sections'}
              </button>
            </div>
          ) : null}

          {activeTab === 'lyrics' ? (
            sections.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-[var(--lc-border)] p-8 text-center space-y-3">
                <p className="text-sm font-semibold">No lyrics added yet</p>
                <p className="text-xs text-[var(--lc-text-muted)] max-w-md mx-auto">
                  {song.copyright_info ||
                    (canEditSong
                      ? 'Click "Add / Edit Lyrics" above to enter your church-licensed verses, chorus, and bridge.'
                      : 'Only the original creator or an authorized platform administrator can edit lyrics directly. You can submit a lyric suggestion for review.')}
                </p>
                {canEditSong ? (
                  <button
                    type="button"
                    onClick={() => setActiveTab('edit_lyrics')}
                    className="rounded-xl bg-[#7041A5] text-white px-4 py-2 text-xs font-semibold"
                  >
                    Add Lyrics Now
                  </button>
                ) : user && !isSuspended && isDbSong ? (
                  <button
                    type="button"
                    onClick={() => openSuggestModal('lyrics')}
                    className="rounded-xl border border-[#8B5CF6]/45 bg-[#7041A5]/15 text-[#C4A5FF] px-4 py-2 text-xs font-semibold"
                  >
                    Suggest Lyrics
                  </button>
                ) : null}
              </div>
            ) : (() => {
              const allOrderedSections =
                followArrangement && arrangement.length > 0
                  ? expandSongSectionsByArrangement(sections, arrangement)
                  : sections.map((sec, idx) => ({
                      key: `${sec.id}-${idx}`,
                      section: sec,
                      occurrenceNumber: 1,
                      totalOccurrences: 1,
                      isRepeat: false,
                    }))
              const totalLyricLines = allOrderedSections.reduce(
                (acc, item) => acc + Math.max(1, (item.section.content || '').split('\n').length),
                0
              )
              const needsTruncationPreview = allOrderedSections.length > 2 || totalLyricLines > 12
              const visibleSections =
                needsTruncationPreview && !lyricsExpanded
                  ? allOrderedSections.slice(0, 2)
                  : allOrderedSections

              return (
                <div className="space-y-4">
                  <div className="relative space-y-4">
                    {visibleSections.map(({ key: rowKey, section: sec, occurrenceNumber, isRepeat }) => (
                      <div
                        key={rowKey}
                        className="rounded-2xl bg-[var(--lc-bg)] p-5 border border-[var(--lc-border)] space-y-2"
                      >
                        <div className="flex items-center justify-between">
                          <div className="flex items-center gap-2">
                            <span className="text-xs font-bold uppercase tracking-wider text-[#C4A5FF]">
                              {sec.section_label}
                            </span>
                            {isRepeat ? (
                              <span className="rounded-full bg-[#7041A5]/25 px-2 py-0.5 text-[10px] font-semibold text-[#C4A5FF]">
                                Repeat #{occurrenceNumber}
                              </span>
                            ) : null}
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              navigator.clipboard?.writeText(sec.content)
                              showToast(`Copied ${sec.section_label}`)
                            }}
                            className="text-[11px] text-[var(--lc-text-muted)] hover:text-white inline-flex items-center gap-1"
                          >
                            <Copy className="h-3 w-3" /> Copy
                          </button>
                        </div>
                        <p className="whitespace-pre-line text-sm sm:text-base leading-relaxed">{sec.content}</p>
                      </div>
                    ))}
                  </div>

                  {needsTruncationPreview ? (
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                      <span className="text-xs text-[var(--lc-text-muted)]">
                        {lyricsExpanded
                          ? `Showing all ${allOrderedSections.length} sections`
                          : `Showing preview (${visibleSections.length} of ${allOrderedSections.length} sections)`}
                      </span>
                      <button
                        type="button"
                        aria-expanded={lyricsExpanded}
                        onClick={() => setLyricsExpanded((v) => !v)}
                        className="min-h-[40px] inline-flex items-center gap-1.5 rounded-xl border border-[#8B5CF6]/45 bg-[#7041A5]/15 hover:bg-[#7041A5]/30 px-4 py-2 text-xs font-semibold text-[#C4A5FF] transition focus:outline-none focus:ring-2 focus:ring-[#8B5CF6]/60"
                      >
                        {lyricsExpanded ? 'Collapse Lyrics' : `View All Lyrics (${allOrderedSections.length} Sections)`}
                      </button>
                    </div>
                  ) : null}
                </div>
              )
            })()
          ) : null}

          {activeTab === 'chords' ? (
            chordPro.trim() ? (
              <ChordSheetDisplay
                chordProText={chordPro}
                baseKey={chordBaseKey}
                displayKey={displayKey}
                sections={sections}
                arrangement={arrangement}
                applyArrangement={followArrangement}
              />
            ) : (
              <div className="rounded-2xl border border-dashed border-[var(--lc-border)] p-8 text-center space-y-3 text-xs text-[var(--lc-text-muted)]">
                <p>No chord sheet saved yet.</p>
                {canEditSong ? (
                  <button
                    type="button"
                    onClick={() => setActiveTab('edit_chords')}
                    className="rounded-xl bg-[#7041A5] text-white px-4 py-2 font-semibold"
                  >
                    Add Chords & Key
                  </button>
                ) : user && !isSuspended && isDbSong ? (
                  <button
                    type="button"
                    onClick={() => openSuggestModal('chords')}
                    className="rounded-xl border border-[#8B5CF6]/45 bg-[#7041A5]/15 text-[#C4A5FF] px-4 py-2 font-semibold"
                  >
                    Suggest Chords & Key
                  </button>
                ) : null}
              </div>
            )
          ) : null}

          {activeTab === 'edit_lyrics' && canEditActiveVersion ? (
            (() => {
              const isIsolatedVersionRecord = Boolean(
                selectedVersion &&
                  !selectedVersion.isDefault &&
                  (selectedVersion.sourceKind === 'db_version' || selectedVersion.sourceKind === 'local_version')
              )
              const targetEditId = isIsolatedVersionRecord
                ? `ver:${selectedVersion!.id}`
                : selectedVersion?.backingSongId || song.id
              return (
                <LyricsEditor
                  key={`lyr-${targetEditId}-${selectedVersion?.id || 'default'}`}
                  songId={targetEditId}
                  language={selectedVersion?.language || song.language}
                  initialSections={sections}
                  initialArrangement={arrangement}
                  userId={user?.id || 'local'}
                  onSaved={(saved, savedArrangement) => {
                    setSections(saved)
                    setArrangement(savedArrangement)
                    setActiveTab('lyrics')
                    if (isIsolatedVersionRecord && selectedVersion) {
                      const rawText = saved.map((sec) => `[${sec.section_label}]\n${sec.content}`).join('\n\n')
                      void updateMusicalVersionContentUnified(
                        selectedVersion,
                        { lyricsText: rawText, arrangementOrder: savedArrangement },
                        user?.id
                      )
                        .then(() => loadSong(true))
                        .catch((err) => showToast(getSupabaseErrorMessage(err, 'Could not save version lyrics.')))
                    } else {
                      setSong((prev) => (prev ? { ...prev, has_lyrics: saved.length > 0 } : prev))
                    }
                  }}
                />
              )
            })()
          ) : null}

          {activeTab === 'edit_chords' && canEditActiveVersion ? (
            (() => {
              const isIsolatedVersionRecord = Boolean(
                selectedVersion &&
                  !selectedVersion.isDefault &&
                  (selectedVersion.sourceKind === 'db_version' || selectedVersion.sourceKind === 'local_version')
              )
              const targetEditId = isIsolatedVersionRecord
                ? `ver:${selectedVersion!.id}`
                : selectedVersion?.backingSongId || song.id
              return (
                <ChordEditor
                  key={`ch-${targetEditId}-${selectedVersion?.id || 'default'}`}
                  songId={targetEditId}
                  initialKey={chordBaseKey}
                  initialChordPro={chordPro}
                  sections={sections}
                  arrangement={arrangement}
                  userId={user?.id || 'local'}
                  onSaved={(savedText, savedKey) => {
                    setChordPro(savedText)
                    setChordBaseKey(savedKey)
                    setDisplayKey(savedKey)
                    setActiveTab('chords')
                    if (isIsolatedVersionRecord && selectedVersion) {
                      void updateMusicalVersionContentUnified(
                        selectedVersion,
                        { chordProText: savedText, musicalKey: savedKey },
                        user?.id
                      )
                        .then(() => loadSong(true))
                        .catch((err) => showToast(getSupabaseErrorMessage(err, 'Could not save version chords.')))
                    } else {
                      setSong((prev) => (prev ? { ...prev, has_chords: true, original_key: savedKey } : prev))
                    }
                  }}
                />
              )
            })()
          ) : null}
        </div>

        <div className="pt-4 border-t border-[var(--lc-border)] text-[11px] text-[var(--lc-text-muted)] flex flex-wrap justify-between gap-2">
          <span>
            {song.credits ? `Credits: ${song.credits} • ` : ''}License: {song.license_type}
          </span>
          <span>{song.copyright_info}</span>
        </div>
      </div>

      {/* YouTube Multi-Version Player */}
      <YouTubeIntegration
        key={`yt-${song.id}`}
        songId={song.id}
        primaryUrl={song.youtube_url}
        videos={(song.youtube_videos || []) as YoutubeVideoRef[]}
        canEdit={canEditSong}
        currentCoverUrl={song.cover_url || ''}
        onUpdated={(primaryUrl, videos) =>
          setSong((prev) => (prev ? { ...prev, youtube_url: primaryUrl, youtube_videos: videos } : prev))
        }
        onApplyCoverThumbnail={canEditSong ? handleSelectArtworkUrl : undefined}
      />

      {/* Community Edit Suggestions & Creator Review Queue */}
      {user && isDbSong ? (
        <div className="lc-card p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-bold text-base flex items-center gap-2">
                <MessageSquarePlus className="h-4 w-4 text-[#8B5CF6]" />
                Community Suggestions ({suggestions.length})
              </h2>
              <p className="text-xs text-[var(--lc-text-muted)]">
                {canEditSong
                  ? 'Review community corrections below. Accepting applies changes transactionally while preserving your original attribution.'
                  : 'Suggest improvements without altering the creator’s original song directly. You can see suggestions you submitted here.'}
              </p>
            </div>
            {!isSuspended ? (
              <button
                type="button"
                onClick={() => openSuggestModal('metadata')}
                className="rounded-xl border border-[#8B5CF6]/45 bg-[#7041A5]/15 hover:bg-[#7041A5]/25 px-3 py-1.5 text-xs font-semibold text-[#C4A5FF]"
              >
                + New Suggestion
              </button>
            ) : null}
          </div>

          {suggestions.length === 0 ? (
            <p className="text-xs text-[var(--lc-text-muted)] py-3">
              No edit suggestions recorded yet for this song.
            </p>
          ) : (
            <div className="space-y-3">
              {suggestions.map((sug) => {
                const submitter = sug.suggested_by ? suggestionAuthors[sug.suggested_by] : undefined
                const statusBadge =
                  sug.status === 'accepted' || sug.status === 'approved'
                    ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                    : sug.status === 'rejected'
                      ? 'bg-red-500/15 text-red-300 border-red-500/30'
                      : 'bg-amber-500/15 text-amber-300 border-amber-500/30'
                return (
                  <div
                    key={sug.id}
                    className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] p-4 space-y-2.5 text-xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="rounded-md bg-[#7041A5]/20 px-2 py-0.5 font-semibold uppercase text-[10px] text-[#C4A5FF]">
                          {sug.suggestion_category}
                        </span>
                        <span className={`rounded-full border px-2 py-0.5 font-semibold capitalize text-[10px] ${statusBadge}`}>
                          {sug.status}
                        </span>
                        <span className="font-semibold text-sm">{sug.summary}</span>
                      </div>
                      <span className="text-[11px] text-[var(--lc-text-muted)]">
                        {sug.submitter_type === 'guest' ? (
                          `Guest (${sug.guest_identifier || 'visitor'})`
                        ) : submitter?.username ? (
                          <Link to={`/creator/${submitter.username}`} className="text-[#C4A5FF] hover:underline">
                            @{submitter.username}
                          </Link>
                        ) : (
                          'Contributor'
                        )}{' '}
                        • {new Date(sug.created_at).toLocaleDateString()}
                      </span>
                    </div>

                    {sug.explanation ? (
                      <p className="text-[var(--lc-text-muted)]">{sug.explanation}</p>
                    ) : null}

                    {sug.reference_url ? (
                      <a
                        href={sug.reference_url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-[#C4A5FF] hover:underline"
                      >
                        <ExternalLink className="h-3 w-3" />
                        Reference source
                      </a>
                    ) : null}

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-2 pt-1">
                      <div className="rounded-lg border border-[var(--lc-border)] p-2.5">
                        <p className="text-[10px] uppercase tracking-wider text-[var(--lc-text-muted)] mb-1">
                          Original Value
                        </p>
                        <pre className="whitespace-pre-wrap break-words text-[11px] font-mono text-[var(--lc-text-muted)] max-h-36 overflow-y-auto">
                          {JSON.stringify(sug.original_value || {}, null, 2)}
                        </pre>
                      </div>
                      <div className="rounded-lg border border-[#8B5CF6]/30 p-2.5">
                        <p className="text-[10px] uppercase tracking-wider text-[#C4A5FF] mb-1">
                          Proposed Value
                        </p>
                        <pre className="whitespace-pre-wrap break-words text-[11px] font-mono max-h-36 overflow-y-auto">
                          {JSON.stringify(
                            Object.keys(sug.proposed_value || {}).length > 0
                              ? sug.proposed_value
                              : sug.proposed_payload || {},
                            null,
                            2
                          )}
                        </pre>
                      </div>
                    </div>

                    {sug.moderation_note || sug.reviewer_id ? (
                      <p className="text-[11px] text-[#C4A5FF]">
                        {sug.moderation_note ? `Reviewer note: ${sug.moderation_note}` : 'Reviewed'}
                        {sug.reviewer_id && suggestionAuthors[sug.reviewer_id]?.username
                          ? ` • by @${suggestionAuthors[sug.reviewer_id].username}`
                          : ''}
                        {sug.decided_at ? ` • ${new Date(sug.decided_at).toLocaleDateString()}` : ''}
                      </p>
                    ) : null}

                    {sug.status === 'pending' && canEditSong ? (
                      <div className="flex flex-col sm:flex-row gap-2 pt-2 border-t border-[var(--lc-border)]">
                        <input
                          type="text"
                          value={reviewNotes[sug.id] || ''}
                          onChange={(e) =>
                            setReviewNotes((prev) => ({ ...prev, [sug.id]: e.target.value }))
                          }
                          placeholder="Optional note for contributor..."
                          className="flex-1 rounded-lg border border-[var(--lc-border)] bg-[var(--lc-surface)] px-2.5 py-1.5 text-xs"
                        />
                        <div className="flex gap-2">
                          <button
                            type="button"
                            disabled={reviewingId === sug.id}
                            onClick={() => handleReviewSuggestion(sug.id, 'accepted')}
                            className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white px-3 py-1.5 font-semibold"
                          >
                            {reviewingId === sug.id ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <Check className="h-3.5 w-3.5" />
                            )}
                            Accept & Apply
                          </button>
                          <button
                            type="button"
                            disabled={reviewingId === sug.id}
                            onClick={() => handleReviewSuggestion(sug.id, 'rejected')}
                            className="inline-flex items-center gap-1 rounded-lg border border-red-500/40 bg-red-500/10 hover:bg-red-500/20 text-red-300 px-3 py-1.5 font-semibold"
                          >
                            Reject
                          </button>
                        </div>
                      </div>
                    ) : null}
                  </div>
                )
              })}
            </div>
          )}
        </div>
      ) : null}

      {/* Threaded Community Comments & Replies */}
      <CommentsSection resourceType="song" resourceId={song.id} resourceTitle={song.title} />

      {/* Edit Metadata / Key Modal */}
      {editMetaModal ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
          <div className="lc-card max-w-lg w-full p-6 space-y-4 max-h-[88vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <h2 className="font-bold text-base">Edit Song Metadata & Key</h2>
              <button type="button" onClick={() => setEditMetaModal(false)} className="p-1">
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleSaveMetadata} className="space-y-3 text-xs">
              <div className="space-y-1">
                <label className="font-semibold">Title</label>
                <input
                  required
                  value={metaDraft.title}
                  onChange={(e) => setMetaDraft((d) => ({ ...d, title: e.target.value }))}
                  className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2 text-sm"
                />
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <div className="space-y-1">
                  <label className="font-semibold">Artist</label>
                  <input
                    required
                    value={metaDraft.artist_name}
                    onChange={(e) => setMetaDraft((d) => ({ ...d, artist_name: e.target.value }))}
                    className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2"
                  />
                </div>
                <div className="space-y-1">
                  <label className="font-semibold">Worship Band</label>
                  <input
                    value={metaDraft.worship_band}
                    onChange={(e) => setMetaDraft((d) => ({ ...d, worship_band: e.target.value }))}
                    className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2"
                  />
                </div>
              </div>
              <div className="grid grid-cols-3 gap-2.5">
                <div className="space-y-1">
                  <label className="font-semibold">Musical Key</label>
                  <select
                    value={metaDraft.original_key}
                    onChange={(e) => setMetaDraft((d) => ({ ...d, original_key: e.target.value }))}
                    className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-2.5 py-2"
                  >
                    <optgroup label="Major Keys">
                      {MAJOR_KEY_OPTIONS.map((k) => (
                        <option key={k.value} value={k.value}>
                          {k.label}
                        </option>
                      ))}
                    </optgroup>
                    <optgroup label="Minor Keys">
                      {MINOR_KEY_OPTIONS.map((k) => (
                        <option key={k.value} value={k.value}>
                          {k.label}
                        </option>
                      ))}
                    </optgroup>
                  </select>
                </div>
                <div className="space-y-1">
                  <label className="font-semibold">Tempo (BPM)</label>
                  <input
                    type="number"
                    value={metaDraft.tempo_bpm}
                    onChange={(e) => setMetaDraft((d) => ({ ...d, tempo_bpm: e.target.value }))}
                    className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-2.5 py-2"
                  />
                </div>
                <div className="space-y-1">
                  <label className="font-semibold">Time Sig</label>
                  <input
                    value={metaDraft.time_signature}
                    onChange={(e) => setMetaDraft((d) => ({ ...d, time_signature: e.target.value }))}
                    className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-2.5 py-2"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <div className="space-y-1">
                  <label className="font-semibold">Language</label>
                  <input
                    value={metaDraft.language}
                    onChange={(e) => setMetaDraft((d) => ({ ...d, language: e.target.value }))}
                    className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2"
                  />
                </div>
                <div className="space-y-1">
                  <label className="font-semibold">Category</label>
                  <input
                    value={metaDraft.category_name}
                    onChange={(e) => setMetaDraft((d) => ({ ...d, category_name: e.target.value }))}
                    className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2"
                  />
                </div>
              </div>
              <div className="space-y-1">
                <label className="font-semibold">Bible References</label>
                <input
                  value={metaDraft.bible_references}
                  onChange={(e) => setMetaDraft((d) => ({ ...d, bible_references: e.target.value }))}
                  className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2"
                />
              </div>
              <div className="space-y-1">
                <label className="font-semibold">Description</label>
                <AutoResizeTextarea
                  minRows={2}
                  value={metaDraft.description}
                  onChange={(e) => setMetaDraft((d) => ({ ...d, description: e.target.value }))}
                  className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] p-2.5"
                />
              </div>
              <div className="space-y-1">
                <label className="font-semibold">Cover Artwork Attribution (optional)</label>
                <input
                  value={coverAttribution}
                  onChange={(e) => setCoverAttribution(e.target.value)}
                  placeholder="e.g. Grace Church Media Team / Licensed Unsplash photo"
                  className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2"
                />
              </div>
              <button
                type="submit"
                disabled={actionBusy}
                className="w-full rounded-xl bg-gradient-to-r from-[#7041A5] to-[#8B5CF6] text-white py-2.5 font-semibold"
              >
                Save Song Details
              </button>
            </form>
          </div>
        </div>
      ) : null}

      {/* Add to Workspace Modal */}
      {workspaceModal ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <div className="lc-card max-w-md w-full p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="font-bold text-base">Add Song to Workspace</h2>
              <button type="button" onClick={() => setWorkspaceModal(false)} className="p-1">
                <X className="h-4 w-4" />
              </button>
            </div>
            {workspaces.length === 0 ? (
              <div className="text-xs text-[var(--lc-text-muted)] space-y-3">
                <p>No cloud workspaces loaded yet. You can duplicate this song into your editable library or create a workspace.</p>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={openDuplicateDialog}
                    className="rounded-xl bg-[#7041A5] text-white px-4 py-2 font-semibold"
                  >
                    Duplicate Song
                  </button>
                  <Link to="/workspaces" className="rounded-xl border border-[var(--lc-border)] px-4 py-2 font-semibold">
                    Open Workspaces
                  </Link>
                </div>
              </div>
            ) : (
              <div className="space-y-2 max-h-60 overflow-y-auto">
                {workspaces.map((ws) => (
                  <button
                    key={ws.id}
                    type="button"
                    disabled={actionBusy}
                    onClick={() => void handleAddSongToWorkspace(ws)}
                    title={`Save a workspace copy of this song inside ${ws.name}`}
                    className="w-full text-left rounded-xl border border-[var(--lc-border)] hover:border-[#8B5CF6] p-3 text-xs font-medium flex items-center justify-between disabled:opacity-60"
                  >
                    <span>{ws.name}</span>
                    <span className="text-[#C4A5FF]">{actionBusy ? 'Adding…' : 'Add to workspace →'}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      ) : null}

      {/* Add to Collection Modal */}
      {collectionModal ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <div className="lc-card max-w-md w-full p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="font-bold text-base">Add Song to Worship Collection</h2>
              <button type="button" onClick={() => setCollectionModal(false)} className="p-1">
                <X className="h-4 w-4" />
              </button>
            </div>
            {collections.length > 0 ? (
              <div className="space-y-2 max-h-48 overflow-y-auto">
                {collections.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    disabled={actionBusy}
                    onClick={() => handleAddToCollection(c.id)}
                    className="w-full text-left rounded-xl border border-[var(--lc-border)] hover:border-[#8B5CF6] p-3 text-xs flex items-center justify-between"
                  >
                    <span className="font-semibold">{c.title}</span>
                    <span className="text-[var(--lc-text-muted)]">{c.occasion}</span>
                  </button>
                ))}
              </div>
            ) : null}
            <form onSubmit={handleCreateCollectionAndAdd} className="pt-2 border-t border-[var(--lc-border)] flex gap-2">
              <input
                required
                value={newCollectionTitle}
                onChange={(e) => setNewCollectionTitle(e.target.value)}
                placeholder="Or create new collection..."
                className="flex-1 rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2 text-xs"
              />
              <button
                type="submit"
                disabled={actionBusy}
                className="rounded-xl bg-[#7041A5] text-white px-3.5 py-2 text-xs font-semibold"
              >
                Create & Add
              </button>
            </form>
          </div>
        </div>
      ) : null}

      {/* Suggest Edit Modal */}
      {suggestModal ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
          <div className="lc-card max-w-xl w-full p-6 space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <h2 className="font-bold text-base">Suggest a Song Correction</h2>
              <button type="button" onClick={() => setSuggestModal(false)} className="p-1">
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleSuggestEdit} className="space-y-3 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium mb-1">Suggestion Category</label>
                  <select
                    value={suggestCategory}
                    onChange={(e) => setSuggestCategory(e.target.value as SuggestionCategory)}
                    className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2"
                  >
                    <option value="metadata">Key, Tempo & Scripture</option>
                    <option value="lyrics">Lyrics Correction</option>
                    <option value="chords">Chords & Key Sheet</option>
                    <option value="artist">Artist / Worship Band</option>
                    <option value="links">YouTube Reference Link</option>
                    <option value="category">Song Category</option>
                    <option value="title">Song Title</option>
                  </select>
                </div>
                <div>
                  <label className="block font-medium mb-1">Summary *</label>
                  <input
                    required
                    value={suggestSummary}
                    onChange={(e) => setSuggestSummary(e.target.value)}
                    placeholder="e.g. Correct Verse 2 lyrics or BPM"
                    className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2"
                  />
                </div>
              </div>

              {suggestCategory === 'lyrics' ? (
                <div>
                  <label className="block font-medium mb-1">Proposed Lyrics (use [Verse 1], [Chorus], etc.)</label>
                  <AutoResizeTextarea
                    minRows={7}
                    required
                    value={suggestDraft.lyrics_text}
                    onChange={(e) => setSuggestDraft({ ...suggestDraft, lyrics_text: e.target.value })}
                    className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2 font-mono text-xs"
                  />
                </div>
              ) : null}

              {suggestCategory === 'chords' ? (
                <div className="space-y-2">
                  <div>
                    <label className="block font-medium mb-1">Musical Key</label>
                    <select
                      value={suggestDraft.original_key}
                      onChange={(e) => setSuggestDraft({ ...suggestDraft, original_key: e.target.value })}
                      className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2"
                    >
                      {ALL_MUSICAL_KEYS.map((k) => (
                        <option key={k} value={k}>
                          {k}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block font-medium mb-1">Proposed ChordPro Sheet</label>
                    <AutoResizeTextarea
                      minRows={6}
                      required
                      value={suggestDraft.chord_pro_text}
                      onChange={(e) => setSuggestDraft({ ...suggestDraft, chord_pro_text: e.target.value })}
                      className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2 font-mono text-xs"
                    />
                  </div>
                </div>
              ) : null}

              {suggestCategory === 'title' ? (
                <div>
                  <label className="block font-medium mb-1">Proposed Title</label>
                  <input
                    required
                    value={suggestDraft.title}
                    onChange={(e) => setSuggestDraft({ ...suggestDraft, title: e.target.value })}
                    className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2"
                  />
                </div>
              ) : null}

              {suggestCategory === 'artist' ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block font-medium mb-1">Artist Name</label>
                    <input
                      required
                      value={suggestDraft.artist_name}
                      onChange={(e) => setSuggestDraft({ ...suggestDraft, artist_name: e.target.value })}
                      className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2"
                    />
                  </div>
                  <div>
                    <label className="block font-medium mb-1">Worship Band / Ministry</label>
                    <input
                      value={suggestDraft.worship_band}
                      onChange={(e) => setSuggestDraft({ ...suggestDraft, worship_band: e.target.value })}
                      className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2"
                    />
                  </div>
                </div>
              ) : null}

              {suggestCategory === 'links' ? (
                <div>
                  <label className="block font-medium mb-1">Proposed YouTube URL</label>
                  <input
                    required
                    type="url"
                    value={suggestDraft.youtube_url}
                    onChange={(e) => setSuggestDraft({ ...suggestDraft, youtube_url: e.target.value })}
                    placeholder="https://www.youtube.com/watch?v=..."
                    className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2"
                  />
                </div>
              ) : null}

              {suggestCategory === 'category' ? (
                <div>
                  <label className="block font-medium mb-1">Proposed Category</label>
                  <input
                    required
                    value={suggestDraft.category_name}
                    onChange={(e) => setSuggestDraft({ ...suggestDraft, category_name: e.target.value })}
                    className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2"
                  />
                </div>
              ) : null}

              {suggestCategory === 'metadata' ? (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block font-medium mb-1">Key</label>
                    <select
                      value={suggestDraft.original_key}
                      onChange={(e) => setSuggestDraft({ ...suggestDraft, original_key: e.target.value })}
                      className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2"
                    >
                      {ALL_MUSICAL_KEYS.map((k) => (
                        <option key={k} value={k}>
                          {k}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block font-medium mb-1">Tempo BPM</label>
                    <input
                      type="number"
                      min={21}
                      max={299}
                      value={suggestDraft.tempo_bpm}
                      onChange={(e) => setSuggestDraft({ ...suggestDraft, tempo_bpm: e.target.value })}
                      className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2"
                    />
                  </div>
                  <div>
                    <label className="block font-medium mb-1">Bible Reference</label>
                    <input
                      value={suggestDraft.bible_references}
                      onChange={(e) => setSuggestDraft({ ...suggestDraft, bible_references: e.target.value })}
                      className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2"
                    />
                  </div>
                </div>
              ) : null}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium mb-1">Explanation (optional)</label>
                  <AutoResizeTextarea
                    minRows={2}
                    value={suggestExplanation}
                    onChange={(e) => setSuggestExplanation(e.target.value)}
                    placeholder="Why should this correction be made?"
                    className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2"
                  />
                </div>
                <div>
                  <label className="block font-medium mb-1">Reference URL (optional)</label>
                  <input
                    type="url"
                    value={suggestReferenceUrl}
                    onChange={(e) => setSuggestReferenceUrl(e.target.value)}
                    placeholder="https://..."
                    className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={actionBusy}
                className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-[#7041A5] hover:bg-[#8B5CF6] text-white py-2.5 text-xs font-semibold"
              >
                {actionBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                Submit Suggestion for Creator Review
              </button>
            </form>
          </div>
        </div>
      ) : null}

      {reportModalOpen && song ? (
        <ReportContentModal
          contentType="song"
          contentId={song.id}
          contentLabel={song.title}
          reportedUserId={song.created_by}
          onClose={() => setReportModalOpen(false)}
          onSubmitted={(msg) => showToast(msg)}
        />
      ) : null}

      {shareModalOpen && song ? (
        <ShareResourceModal
          resourceType="song"
          resourceId={song.id}
          resourceTitle={song.title}
          fallbackPath={`/songs/${song.slug || song.id}`}
          userId={user?.id}
          onClose={() => setShareModalOpen(false)}
          onNotify={(msg) => showToast(msg)}
        />
      ) : null}

      {duplicateModalOpen && song ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Duplicate Song to Library"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
        >
          <div className="lc-card max-w-lg w-full p-6 space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="font-bold text-base">Duplicate Song to Your Library</h2>
                <p className="text-[11px] text-[var(--lc-text-muted)]">
                  Saved privately to your library first. Submit for admin review whenever ready to publish publicly.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDuplicateModalOpen(false)}
                className="p-1 rounded-lg hover:bg-white/5"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleDuplicateSong} className="space-y-3 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => setDupMode('variant')}
                  className={`text-left rounded-xl border p-3 transition ${
                    dupMode === 'variant'
                      ? 'border-[#8B5CF6] bg-[#7041A5]/20'
                      : 'border-[var(--lc-border)] hover:border-[#8B5CF6]/50'
                  }`}
                >
                  <p className="font-bold">Alternate Version</p>
                  <p className="text-[11px] text-[var(--lc-text-muted)] mt-0.5">
                    Same song with different Key, BPM, Chords, or Lyrics. Appears in the Original song&apos;s swipeable Versions strip.
                  </p>
                </button>
                <button
                  type="button"
                  onClick={() => setDupMode('remix')}
                  className={`text-left rounded-xl border p-3 transition ${
                    dupMode === 'remix'
                      ? 'border-[#8B5CF6] bg-[#7041A5]/20'
                      : 'border-[var(--lc-border)] hover:border-[#8B5CF6]/50'
                  }`}
                >
                  <p className="font-bold">Remix / New Song</p>
                  <p className="text-[11px] text-[var(--lc-text-muted)] mt-0.5">
                    Independent standalone song in your library derived from this song (separate title & catalog entry).
                  </p>
                </button>
              </div>

              {dupMode === 'variant' ? (
                <>
                  <div className="space-y-1">
                    <label className="font-medium">Version Label *</label>
                    <input
                      required
                      value={dupVersionLabel}
                      onChange={(e) => setDupVersionLabel(e.target.value)}
                      placeholder="e.g. Acoustic Key G • 84 BPM"
                      className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="font-medium">What changed in this version?</label>
                    <div className="flex flex-wrap gap-1.5">
                      {['Key', 'BPM', 'Lyrics', 'Chords', 'Arrangement', 'Language'].map((aspect) => (
                        <button
                          key={aspect}
                          type="button"
                          onClick={() => toggleDupAspect(aspect)}
                          className={`rounded-lg border px-2.5 py-1 text-[11px] font-medium transition ${
                            dupChangedAspects.includes(aspect)
                              ? 'border-[#8B5CF6] bg-[#7041A5]/25 text-[#C4A5FF]'
                              : 'border-[var(--lc-border)] text-[var(--lc-text-muted)]'
                          }`}
                        >
                          {aspect}
                        </button>
                      ))}
                    </div>
                  </div>
                </>
              ) : (
                <div className="space-y-1">
                  <label className="font-medium">New Remix / Song Title *</label>
                  <input
                    required
                    value={dupTitle}
                    onChange={(e) => setDupTitle(e.target.value)}
                    placeholder={`${song.title} (Remix)`}
                    className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2"
                  />
                </div>
              )}

              <div className="grid grid-cols-3 gap-2.5">
                <div className="space-y-1">
                  <label className="font-medium">Key</label>
                  <select
                    value={dupKey}
                    onChange={(e) => setDupKey(e.target.value)}
                    className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-2.5 py-2"
                  >
                    {ALL_MUSICAL_KEYS.map((k) => (
                      <option key={k} value={k}>
                        {k}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1">
                  <label className="font-medium">Tempo (BPM)</label>
                  <input
                    type="number"
                    min={21}
                    max={299}
                    value={dupBpm}
                    onChange={(e) => setDupBpm(e.target.value)}
                    placeholder="72"
                    className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-2.5 py-2"
                  />
                </div>
                <div className="space-y-1">
                  <label className="font-medium">Time Sig</label>
                  <input
                    value={dupTimeSig}
                    onChange={(e) => setDupTimeSig(e.target.value)}
                    className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-2.5 py-2"
                  />
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setDuplicateModalOpen(false)}
                  className="rounded-xl border border-[var(--lc-border)] px-4 py-2 font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={actionBusy}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#7041A5] to-[#8B5CF6] text-white px-4 py-2 font-semibold"
                >
                  {actionBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Copy className="h-3.5 w-3.5" />}
                  Save to Private Library
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}

      {newVersionModalOpen && song ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Submit New Linked Song Version"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
        >
          <div className="lc-card max-w-lg w-full p-6 space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="font-bold text-base">Submit New Linked Version</h2>
                <p className="text-[11px] text-[var(--lc-text-muted)]">
                  Preserves the original reviewed version, history, and attribution without withdrawing it.
                </p>
              </div>
              <button type="button" onClick={() => setNewVersionModalOpen(false)} className="p-1">
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleSubmitNewVersion} className="space-y-3 text-xs">
              <div className="space-y-1">
                <label className="font-medium" htmlFor="new-ver-label">Version Label *</label>
                <input
                  id="new-ver-label"
                  required
                  value={newVerLabel}
                  onChange={(e) => setNewVerLabel(e.target.value)}
                  placeholder="e.g. v2 Corrected Chords & Chorus"
                  className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2"
                />
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div className="space-y-1">
                  <label className="font-medium" htmlFor="new-ver-key">Key</label>
                  <select
                    id="new-ver-key"
                    value={newVerKey}
                    onChange={(e) => setNewVerKey(e.target.value)}
                    className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-2.5 py-2"
                  >
                    {ALL_MUSICAL_KEYS.map((k) => (
                      <option key={k} value={k}>
                        {k}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1">
                  <label className="font-medium" htmlFor="new-ver-bpm">Tempo (BPM)</label>
                  <input
                    id="new-ver-bpm"
                    type="number"
                    min={21}
                    max={299}
                    value={newVerBpm}
                    onChange={(e) => setNewVerBpm(e.target.value)}
                    placeholder="72"
                    className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-2.5 py-2"
                  />
                </div>
              </div>

              <div className="space-y-1">
                <label className="font-medium">Summary Note for Reviewers</label>
                <AutoResizeTextarea
                  minRows={2}
                  value={newVerNotes}
                  onChange={(e) => setNewVerNotes(e.target.value)}
                  placeholder="Describe what improved in this new version..."
                  className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] p-2.5"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setNewVersionModalOpen(false)}
                  className="rounded-xl border border-[var(--lc-border)] px-4 py-2 font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={actionBusy}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#7041A5] to-[#8B5CF6] text-white px-4 py-2 font-semibold"
                >
                  {actionBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
                  Create &amp; Submit Version
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}

      {addMusicalVerOpen && song ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Add Musical Version"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
        >
          <div className="lc-card max-w-xl w-full p-6 space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <h2 className="font-bold text-base flex items-center gap-2">
                <GitBranch className="h-4 w-4 text-[#C4A5FF]" />
                Add Musical Version to &ldquo;{song.title}&rdquo;
              </h2>
              <button
                type="button"
                aria-label="Close add musical version modal"
                onClick={() => setAddMusicalVerOpen(false)}
                className="p-1 rounded-lg hover:bg-white/10"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="text-xs text-[var(--lc-text-muted)]">
              Attaches cleanly under the same canonical song card — no duplicate song card is created.
            </p>
            <form onSubmit={handleSaveMusicalVersion} className="space-y-3 text-xs">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <div className="space-y-1">
                  <label className="font-medium" htmlFor="mv-key">Musical Key</label>
                  <select
                    id="mv-key"
                    value={mvKey}
                    onChange={(e) => setMvKey(e.target.value)}
                    className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-2.5 py-2"
                  >
                    {ALL_MUSICAL_KEYS.map((k) => (
                      <option key={k} value={k}>Key {k}</option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1">
                  <label className="font-medium" htmlFor="mv-bpm">BPM</label>
                  <input
                    id="mv-bpm"
                    type="number"
                    min={20}
                    max={300}
                    value={mvBpm}
                    onChange={(e) => setMvBpm(e.target.value)}
                    className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-2.5 py-2"
                  />
                </div>
                <div className="space-y-1">
                  <label className="font-medium" htmlFor="mv-meter">Time Sig</label>
                  <select
                    id="mv-meter"
                    value={mvTimeSig}
                    onChange={(e) => setMvTimeSig(e.target.value)}
                    className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-2.5 py-2"
                  >
                    <option value="4/4">4/4</option>
                    <option value="3/4">3/4</option>
                    <option value="6/8">6/8</option>
                    <option value="2/4">2/4</option>
                  </select>
                </div>
                <div className="space-y-1">
                  <label className="font-medium" htmlFor="mv-lang">Language</label>
                  <input
                    id="mv-lang"
                    value={mvLanguage}
                    onChange={(e) => setMvLanguage(e.target.value)}
                    className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-2.5 py-2"
                  />
                </div>
              </div>
              <div className="space-y-1">
                <label className="font-medium" htmlFor="mv-label">Arrangement / Version Label (optional)</label>
                <input
                  id="mv-label"
                  value={mvLabel}
                  onChange={(e) => setMvLabel(e.target.value)}
                  placeholder={`e.g. Key ${mvKey} • ${mvBpm || '72'} BPM or Acoustic Sanctuary`}
                  className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2"
                />
              </div>
              <div className="space-y-1">
                <label className="font-medium" htmlFor="mv-lyrics">Version Lyrics (leave unchanged if same as canonical)</label>
                <AutoResizeTextarea
                  id="mv-lyrics"
                  minRows={4}
                  value={mvLyrics}
                  onChange={(e) => setMvLyrics(e.target.value)}
                  className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] p-2.5"
                />
              </div>
              <div className="space-y-1">
                <label className="font-medium" htmlFor="mv-chords">Version Chords (ChordPro)</label>
                <AutoResizeTextarea
                  id="mv-chords"
                  minRows={4}
                  value={mvChords}
                  onChange={(e) => setMvChords(e.target.value)}
                  className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] p-2.5 font-mono"
                />
              </div>
              <div className="space-y-1">
                <label className="font-medium" htmlFor="mv-notes">Notes (optional)</label>
                <input
                  id="mv-notes"
                  value={mvNotes}
                  onChange={(e) => setMvNotes(e.target.value)}
                  placeholder="Capo 2, acoustic bridge repeat..."
                  className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setAddMusicalVerOpen(false)}
                  className="rounded-xl border border-[var(--lc-border)] px-4 py-2 font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={actionBusy}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#7041A5] to-[#8B5CF6] text-white px-4 py-2 font-semibold"
                >
                  {actionBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
                  Save Musical Version
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}

      {deletionModalOpen && song && canRequestSongDeletion ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
          <div className="lc-card max-w-md w-full p-6 space-y-4">
            <h2 className="font-bold text-base">Request Permanent Deletion</h2>
            <p className="text-xs text-[var(--lc-text-muted)]">
              Submit <strong>{song.title}</strong> for permanent deletion review. Only the permanent Owner or an authorized Superadmin can approve and execute permanent deletions.
            </p>
            <form
              onSubmit={async (e) => {
                e.preventDefault()
                setActionBusy(true)
                try {
                  const res = await submitDeletionRequest({
                    resourceType: 'song',
                    resourceId: song.id,
                    reason: deletionReason,
                  })
                  if (res.error) showToast(res.error)
                  else {
                    setDeletionModalOpen(false)
                    setDeletionReason('')
                    showToast('Permanent deletion request submitted for Owner/Superadmin review.')
                  }
                } finally {
                  setActionBusy(false)
                }
              }}
              className="space-y-3 text-xs"
            >
              <AutoResizeTextarea
                minRows={3}
                required
                minLength={5}
                value={deletionReason}
                onChange={(e) => setDeletionReason(e.target.value)}
                placeholder="Reason for permanent deletion request (min 5 characters)..."
                className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] p-2.5"
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setDeletionModalOpen(false)}
                  className="rounded-xl border border-[var(--lc-border)] px-4 py-2"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={actionBusy || deletionReason.trim().length < 5}
                  className="rounded-xl bg-amber-600 hover:bg-amber-500 text-white px-4 py-2 font-semibold disabled:opacity-45"
                >
                  Submit Request
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}

      {coverCropFile && song && canEditSong ? (
        <ImageCropperModal
          initialFile={coverCropFile}
          initialAspect="square"
          lockAspect
          title="Crop Song Cover Picture (1:1 Fixed Ratio)"
          maxDimension={1280}
          onCancel={() => setCoverCropFile(null)}
          onApply={(res) => {
            void handleApplyQuickCroppedCover(res.file)
          }}
        />
      ) : null}

      {artworkModalOpen && song && canEditSong ? (
        <SongArtworkModal
          songTitle={song.title}
          artistName={song.artist_name}
          currentCoverUrl={song.cover_url}
          currentAttribution={coverAttribution || song.cover_attribution || ''}
          youtubeThumbnails={collectYouTubeThumbnailCandidates(
            (song.youtube_videos as YoutubeVideoRef[] | undefined)?.length
              ? (song.youtube_videos as YoutubeVideoRef[])
              : song.youtube_url
                ? [{ label: 'Original', url: song.youtube_url }]
                : []
          )}
          busy={uploadingCover}
          onClose={() => setArtworkModalOpen(false)}
          onSelectUrl={handleSelectArtworkUrl}
          onUploadCroppedFile={handleUploadCroppedArtwork}
          onRemoveArtwork={handleCoverRemove}
        />
      ) : null}
    </div>
  )
}
