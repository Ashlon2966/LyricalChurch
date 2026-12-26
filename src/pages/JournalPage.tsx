import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
} from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import {
  Bold,
  BookHeart,
  BookOpen,
  CheckCircle2,
  Cloud,
  CloudOff,
  Download,
  Edit3,
  ExternalLink,
  Folder,
  FolderPlus,
  HeartHandshake,
  Heading2,
  Highlighter,
  ImagePlus,
  Italic,
  Link2,
  List,
  Lock,
  Notebook,
  PenTool,
  Plus,
  Presentation,
  Quote,
  RefreshCw,
  Save,
  Search,
  Share2,
  Star,
  Trash2,
  Underline,
  Upload,
  Video,
  X,
} from 'lucide-react'
import { HandwritingPad } from '../components/journal/HandwritingPad'
import { AutoResizeTextarea } from '../components/ui/AutoResizeTextarea'
import { EmptyState, LoadingState } from '../components/ui/StateViews'
import { useAuth } from '../contexts/AuthContext'
import { useToast } from '../contexts/ToastContext'
import { BIBLE_BOOKS } from '../lib/bible'
import { validateRequiredText } from '../lib/formValidation'
import {
  connectGoogleDrive,
  disconnectGoogleDrive,
  getDriveConnectionState,
  isValidSafeDriveOrVideoUrl,
  listDriveVideos,
  parseGoogleDriveShareUrl,
  uploadVideoToDrive,
  type DriveConnectionState,
  type DriveVideoItem,
} from '../lib/googleDrive'
import {
  clampJournalChapter,
  extractNotebooksAndFolders,
  getBookChaptersCount,
  normalizeJournalEntry,
  parseJournalBodyWithRef,
  sanitizeJournalHtml,
  stripHtmlToText,
  type JournalAttachment,
  type JournalEntryRecord,
  type LinkedBiblePassage,
} from '../lib/journalHelpers'
import { supabase } from '../lib/supabase'
import { formatSaveOutcomeMessage, isQuotaExceededError } from '../lib/toastMessages'
import { getBibleLocalKV, getSyncQueueForUser, setBibleLocalKV } from '../services/localCache'
import { persistDeck } from '../services/studioStore'
import { appSyncCoordinator } from '../services/syncEngine'
import {
  fetchUserTestimonies,
  saveTestimonyDraft,
  withdrawOrDeleteTestimony,
  type TestimonyRecord,
} from '../services/testimonyStore'
import { createDefaultSlide, type PresentationDeck } from '../types/studio'

export function JournalPage() {
  const { user } = useAuth()
  const { showToast } = useToast()
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()

  const activeMode = searchParams.get('tab') === 'testimony' ? 'testimony' : 'notes'

  const [entries, setEntries] = useState<JournalEntryRecord[]>([])
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [autosaveNote, setAutosaveNote] = useState<string>('')

  // Binder & Filters
  const [activeNotebook, setActiveNotebook] = useState<string>('All')
  const [activeFolder, setActiveFolder] = useState<string>('All')
  const [onlyFavourites, setOnlyFavourites] = useState(false)
  const [onlyHandwritten, setOnlyHandwritten] = useState(false)
  const [search, setSearch] = useState('')
  const [filterType, setFilterType] = useState('All')
  const [sortOrder, setSortOrder] = useState<'newest' | 'oldest' | 'title_asc' | 'title_desc'>('newest')

  // Editor state
  const [editingId, setEditingId] = useState<string | null>(null)
  const [title, setTitle] = useState(() => {
    const ref = searchParams.get('ref')
    return ref ? `Reflection on ${ref}` : ''
  })
  const [bodyHtml, setBodyHtml] = useState(() => {
    const exc = searchParams.get('excerpt')
    return exc ? `<p>${exc.replace(/</g, '&lt;')}</p>` : ''
  })
  const [plainBody, setPlainBody] = useState(() => searchParams.get('excerpt') || '')
  const [entryType, setEntryType] = useState<JournalEntryRecord['entryType']>('reflection')
  const [notebookName, setNotebookName] = useState('Personal Devotions')
  const [folderName, setFolderName] = useState('General')
  const [customNotebookInput, setCustomNotebookInput] = useState('')
  const [customNotebooks, setCustomNotebooks] = useState<string[]>([])
  const [scriptureRef, setScriptureRef] = useState(() => searchParams.get('ref') || '')
  const [linkedPassages, setLinkedPassages] = useState<LinkedBiblePassage[]>([])
  const [pickerBook, setPickerBook] = useState('Psalms')
  const [pickerChapter, setPickerChapter] = useState(23)
  const [pickerVerse, setPickerVerse] = useState('1-6')
  const [tagsInput, setTagsInput] = useState('')
  const [isPrivate, setIsPrivate] = useState(true)
  const [isFavourite, setIsFavourite] = useState(false)
  const [showSketchPad, setShowSketchPad] = useState(false)
  const [drawingDataUrl, setDrawingDataUrl] = useState('')
  const [attachments, setAttachments] = useState<JournalAttachment[]>([])

  const editorRef = useRef<HTMLDivElement | null>(null)
  const autosaveTimerRef = useRef<number | null>(null)

  // Testimony & Google Drive State (4.4)
  const [testimonies, setTestimonies] = useState<TestimonyRecord[]>([])
  const [driveState, setDriveState] = useState<DriveConnectionState>(() => getDriveConnectionState(user?.id))
  const [driveVideos, setDriveVideos] = useState<DriveVideoItem[]>([])
  const [driveBusy, setDriveBusy] = useState(false)
  const [testId, setTestId] = useState<string | null>(null)
  const [testSourceJournalId, setTestSourceJournalId] = useState<string | null>(null)
  const [testTitle, setTestTitle] = useState('')
  const [testBody, setTestBody] = useState('')
  const [testScripture, setTestScripture] = useState('')
  const [testTags, setTestTags] = useState('')
  const [testVideoProvider, setTestVideoProvider] = useState<'none' | 'google_drive' | 'external_url'>('none')
  const [selectedDriveVideo, setSelectedDriveVideo] = useState<DriveVideoItem | null>(null)
  const [driveShareLink, setDriveShareLink] = useState('')
  const [externalVideoUrl, setExternalVideoUrl] = useState('')
  const [explicitConsent, setExplicitConsent] = useState(false)
  const [savingTestimony, setSavingTestimony] = useState(false)

  useEffect(() => {
    setDriveState(getDriveConnectionState(user?.id))
    setDriveVideos([])
  }, [user?.id])

  const loadEntries = useCallback(async () => {
    if (!user) {
      setLoading(false)
      return
    }
    setLoading(true)
    const cachedRaw = (await getBibleLocalKV<Array<Record<string, unknown>>>(`journal:${user.id}`)) ?? []
    const cached = cachedRaw.map((item) => normalizeJournalEntry(item))
    if (cached.length > 0) setEntries(cached)

    const [myTestimonies] = await Promise.all([fetchUserTestimonies(user.id)])
    setTestimonies(myTestimonies)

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
          const remoteMap = new Map<string, JournalEntryRecord>()
          for (const r of data) {
            const parsedLegacy = parseJournalBodyWithRef(String(r.body || ''))
            remoteMap.set(
              String(r.id),
              normalizeJournalEntry({
                id: r.id,
                title: r.title,
                body: parsedLegacy.body || r.body,
                scriptureRef: parsedLegacy.scriptureRef,
                contentHtml: r.content_html,
                entryType: r.entry_type,
                notebookName: r.notebook_name,
                folderName: r.folder_name,
                drawingDataUrl: r.drawing_data_url,
                attachments: r.attachments,
                isFavourite: r.is_favourite,
                linkedPassages: r.linked_passages,
                tags: r.tags,
                isPrivate: r.is_private,
                createdAt: r.created_at,
                remoteUpdatedAt: r.updated_at,
              })
            )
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
          const merged = Array.from(remoteMap.values()).sort((a, b) =>
            b.createdAt.localeCompare(a.createdAt)
          )
          setEntries(merged)
          await setBibleLocalKV(`journal:${user.id}`, merged)
        }
      } catch {
        // Offline cache already loaded safely
      }
    }
    setLoading(false)
  }, [user])

  useEffect(() => {
    void loadEntries()
  }, [loadEntries])

  useEffect(() => {
    if (editorRef.current && editorRef.current.innerHTML !== bodyHtml) {
      editorRef.current.innerHTML = bodyHtml
    }
  }, [editingId, bodyHtml])

  const { notebooks, folders } = useMemo(() => {
    const base = extractNotebooksAndFolders(entries)
    return {
      notebooks: Array.from(new Set([...base.notebooks, ...customNotebooks])),
      folders: base.folders,
    }
  }, [entries, customNotebooks])

  const buildEntryPayload = useCallback(
    (idOverride?: string): JournalEntryRecord => {
      const cleanHtml = sanitizeJournalHtml(bodyHtml)
      const textBody = plainBody.trim() || stripHtmlToText(cleanHtml)
      return normalizeJournalEntry({
        id: idOverride || editingId || crypto.randomUUID(),
        title: title.trim() || 'Untitled Note',
        body: textBody,
        contentHtml: cleanHtml,
        entryType,
        notebookName,
        folderName,
        scriptureRef: scriptureRef.trim(),
        linkedPassages,
        drawingDataUrl,
        attachments,
        tags: tagsInput.split(',').map((t) => t.trim()).filter(Boolean),
        isFavourite,
        isPrivate,
        createdAt: entries.find((e) => e.id === editingId)?.createdAt || new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        remoteUpdatedAt: entries.find((e) => e.id === editingId)?.remoteUpdatedAt ?? null,
      })
    },
    [
      bodyHtml,
      plainBody,
      editingId,
      title,
      entryType,
      notebookName,
      folderName,
      scriptureRef,
      linkedPassages,
      drawingDataUrl,
      attachments,
      tagsInput,
      isFavourite,
      isPrivate,
      entries,
    ]
  )

  const persistEntryRecord = useCallback(
    async (item: JournalEntryRecord, silentAutosave = false) => {
      if (!user) return
      const next = [item, ...entries.filter((e) => e.id !== item.id)]
      setEntries(next)
      const cacheRes = await setBibleLocalKV(`journal:${user.id}`, next)
      if (!cacheRes.ok) {
        if (!silentAutosave) {
          showToast(
            isQuotaExceededError(cacheRes.error)
              ? 'Local browser storage quota reached. Keep sketches/images compact or clear cache.'
              : cacheRes.error || 'Could not save to local storage.',
            'error'
          )
        }
        return
      }

      const fullBody = item.scriptureRef ? `[${item.scriptureRef}]\n\n${item.body}` : item.body
      const syncRes = await appSyncCoordinator.enqueueOperation({
        userId: user.id,
        entityType: 'journal_entry',
        recordId: item.id,
        operationType: 'upsert',
        baseUpdatedAt: item.remoteUpdatedAt ?? null,
        payload: {
          title: item.title,
          body: fullBody,
          contentHtml: item.contentHtml,
          entryType: item.entryType,
          notebookName: item.notebookName,
          folderName: item.folderName,
          drawingDataUrl: item.drawingDataUrl,
          attachments: item.attachments,
          isFavourite: item.isFavourite,
          linkedPassages: item.linkedPassages,
          tags: item.tags,
          isPrivate: item.isPrivate,
        },
      })

      if (syncRes.syncedImmediately) {
        const stamped = next.map((e) =>
          e.id === item.id ? { ...e, remoteUpdatedAt: new Date().toISOString() } : e
        )
        setEntries(stamped)
        await setBibleLocalKV(`journal:${user.id}`, stamped)
      }

      if (silentAutosave) {
        setAutosaveNote(`Autosaved ${new Date().toLocaleTimeString()}`)
      } else {
        const outcome = formatSaveOutcomeMessage({
          savedLocally: true,
          syncedToCloud: syncRes.syncedImmediately,
          queued: Boolean(syncRes.op && !syncRes.syncedImmediately && !syncRes.conflict),
          conflict: syncRes.conflict,
          itemLabel: editingId ? 'Journal note update' : 'Journal note',
        })
        showToast({ type: outcome.tone, message: outcome.text })
      }
    },
    [user, entries, editingId, showToast]
  )

  // Debounced autosave while editing an existing note
  useEffect(() => {
    if (!editingId || !user || !title.trim()) return
    if (autosaveTimerRef.current) window.clearTimeout(autosaveTimerRef.current)
    autosaveTimerRef.current = window.setTimeout(() => {
      const draft = buildEntryPayload(editingId)
      void persistEntryRecord(draft, true)
    }, 1100)
    return () => {
      if (autosaveTimerRef.current) window.clearTimeout(autosaveTimerRef.current)
    }
  }, [editingId, user, title, bodyHtml, plainBody, notebookName, folderName, drawingDataUrl, attachments, isFavourite, linkedPassages, scriptureRef, tagsInput, isPrivate])

  const resetForm = () => {
    setEditingId(null)
    setTitle('')
    setBodyHtml('')
    setPlainBody('')
    setEntryType('reflection')
    setNotebookName('Personal Devotions')
    setFolderName('General')
    setScriptureRef('')
    setLinkedPassages([])
    setTagsInput('')
    setIsPrivate(true)
    setIsFavourite(false)
    setDrawingDataUrl('')
    setAttachments([])
    setShowSketchPad(false)
    setAutosaveNote('')
  }

  const handleSaveEntry = async (e: FormEvent) => {
    e.preventDefault()
    if (!user) return
    const titleCheck = validateRequiredText(title, 'Journal title', { minLength: 2, maxLength: 160 })
    if (!titleCheck.ok) {
      showToast(titleCheck.error || 'Please enter a journal title.', 'error')
      return
    }
    const textCheck = plainBody.trim() || stripHtmlToText(bodyHtml) || drawingDataUrl
    if (!textCheck) {
      showToast('Please write a reflection or attach a handwritten sketch.', 'error')
      return
    }
    setSaving(true)
    try {
      const item = buildEntryPayload()
      await persistEntryRecord(item, false)
      resetForm()
    } finally {
      setSaving(false)
    }
  }

  const startEditingEntry = (entry: JournalEntryRecord) => {
    setEditingId(entry.id)
    setTitle(entry.title)
    const html = entry.contentHtml || (entry.body ? `<p>${entry.body.replace(/\n+/g, '</p><p>')}</p>` : '')
    setBodyHtml(html)
    setPlainBody(entry.body)
    setEntryType(entry.entryType)
    setNotebookName(entry.notebookName)
    setFolderName(entry.folderName)
    setScriptureRef(entry.scriptureRef)
    setLinkedPassages(entry.linkedPassages)
    setTagsInput(entry.tags.join(', '))
    setIsPrivate(entry.isPrivate)
    setIsFavourite(entry.isFavourite)
    setDrawingDataUrl(entry.drawingDataUrl)
    setAttachments(entry.attachments)
    setShowSketchPad(Boolean(entry.drawingDataUrl))
    setAutosaveNote('Editing note (autosave active)')
  }

  const applyRichCommand = (command: string, value?: string) => {
    const el = editorRef.current
    if (!el) return
    el.focus()
    document.execCommand(command, false, value)
    const nextHtml = sanitizeJournalHtml(el.innerHTML)
    setBodyHtml(nextHtml)
    setPlainBody(stripHtmlToText(nextHtml))
  }

  const handleImageAttachment = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file || !file.type.startsWith('image/')) {
      showToast('Please select a PNG, JPEG, or WebP image.', 'error')
      return
    }
    if (file.size > 3 * 1024 * 1024) {
      showToast('Please keep inline note images under 3 MB so offline sync stays fast.', 'error')
      return
    }
    const reader = new FileReader()
    reader.onload = () => {
      const dataUrl = typeof reader.result === 'string' ? reader.result : ''
      if (!dataUrl.startsWith('data:image/')) return
      setAttachments((prev) => [
        ...prev,
        {
          id: crypto.randomUUID(),
          name: file.name,
          mimeType: file.type,
          kind: 'image',
          url: dataUrl,
          sizeBytes: file.size,
          addedAt: new Date().toISOString(),
        },
      ])
    }
    reader.readAsDataURL(file)
  }

  const addLinkedPassage = () => {
    const cleanChapter = clampJournalChapter(pickerBook, pickerChapter)
    setPickerChapter(cleanChapter)
    const verseLabel = pickerVerse.trim() ? `:${pickerVerse.trim()}` : ''
    const label = `${pickerBook} ${cleanChapter}${verseLabel}`
    setLinkedPassages((prev) => {
      if (prev.some((p) => p.label === label)) return prev
      return [...prev, { book: pickerBook, chapter: cleanChapter, label }]
    })
    if (!scriptureRef.trim()) setScriptureRef(label)
  }

  const handleToggleEntryFavourite = async (entry: JournalEntryRecord) => {
    const updated = { ...entry, isFavourite: !entry.isFavourite, updatedAt: new Date().toISOString() }
    await persistEntryRecord(updated, true)
  }

  const handleDeleteEntry = async (id: string) => {
    if (!user) return
    const next = entries.filter((e) => e.id !== id)
    setEntries(next)
    await setBibleLocalKV(`journal:${user.id}`, next)
    await appSyncCoordinator.enqueueOperation({
      userId: user.id,
      entityType: 'journal_entry',
      recordId: id,
      operationType: 'delete',
      baseUpdatedAt: null,
      payload: {},
    })
    if (editingId === id) resetForm()
    showToast('Journal note deleted.', 'info')
  }

  const turnEntryIntoSlides = async (entry: JournalEntryRecord) => {
    if (!user) return
    const deckId = `deck-${crypto.randomUUID()}`
    const deck: PresentationDeck = {
      id: deckId,
      title: entry.title,
      contentCategory: 'sermon_notes',
      aspectRatio: '16:9',
      width: 1920,
      height: 1080,
      unit: 'px',
      headerFooter: {},
      slides: [createDefaultSlide(entry.title, entry.body, entry.scriptureRef || entry.entryType)],
      updatedAt: new Date().toISOString(),
    }
    await persistDeck(deck, user.id)
    showToast('Presentation created in Studio.', 'success')
    navigate(`/studio/${deckId}`)
  }

  const exportJournalMarkdown = () => {
    const md = entries
      .map(
        (e) =>
          `## ${e.title}\n_${e.notebookName} / ${e.folderName} • ${e.entryType} • ${e.scriptureRef || 'General'} • ${new Date(e.createdAt).toLocaleDateString()}_\n\n${e.body}\n\nTags: ${e.tags.join(', ')}\n`
      )
      .join('\n---\n\n')
    const blob = new Blob([`# My Bible Journal\n\n${md}`], { type: 'text/markdown;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = 'lyricalchurch-journal.md'
    a.click()
    URL.revokeObjectURL(url)
  }

  // Google Drive & Testimony handlers (4.4)
  const handleConnectDrive = async () => {
    if (!user) return
    setDriveBusy(true)
    try {
      const next = await connectGoogleDrive(user.id)
      setDriveState(next)
      if (next.status === 'connected') {
        showToast('Google Drive connected with minimal file-only access.', 'success')
        const listRes = await listDriveVideos(user.id)
        setDriveVideos(listRes.files)
        setDriveState((prev) => ({ ...prev, status: listRes.status, errorMessage: listRes.error }))
      } else if (next.errorMessage) {
        showToast(next.errorMessage, 'error')
      }
    } finally {
      setDriveBusy(false)
    }
  }

  const handleRefreshDriveVideos = async () => {
    if (!user) return
    setDriveBusy(true)
    try {
      const res = await listDriveVideos(user.id)
      setDriveVideos(res.files)
      setDriveState((prev) => ({ ...prev, status: res.status, errorMessage: res.error }))
      if (res.error) showToast(res.error, 'error')
    } finally {
      setDriveBusy(false)
    }
  }

  const handleUploadDriveVideo = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file || !user) return
    setDriveBusy(true)
    try {
      const res = await uploadVideoToDrive(user.id, file)
      if (res.file) {
        setDriveVideos((prev) => [res.file!, ...prev])
        setSelectedDriveVideo(res.file)
        setDriveShareLink(res.file.webViewLink || `https://drive.google.com/file/d/${res.file.id}/view`)
        setTestVideoProvider('google_drive')
        showToast(`Uploaded "${res.file.name}" privately to your Google Drive.`, 'success')
      } else {
        setDriveState((prev) => ({ ...prev, status: res.status, errorMessage: res.error }))
        showToast(res.error || 'Upload failed.', 'error')
      }
    } finally {
      setDriveBusy(false)
    }
  }

  const handleSaveTestimony = async (submitForModeration: boolean) => {
    if (!user) return
    let resolvedDriveFileId = selectedDriveVideo?.id || ''
    let resolvedDriveFileName = selectedDriveVideo?.name || ''
    let resolvedVideoUrl = externalVideoUrl.trim()

    if (testVideoProvider === 'google_drive') {
      const linkTrimmed = driveShareLink.trim()
      if (linkTrimmed) {
        const parsedDrive = parseGoogleDriveShareUrl(linkTrimmed)
        if (!parsedDrive.valid || !parsedDrive.canonicalUrl || !parsedDrive.id) {
          showToast(parsedDrive.error || 'Please enter a valid Google Drive file or folder link.', 'error')
          return
        }
        resolvedVideoUrl = parsedDrive.canonicalUrl
        if (!selectedDriveVideo || selectedDriveVideo.id !== parsedDrive.id) {
          resolvedDriveFileId = parsedDrive.id
          resolvedDriveFileName =
            parsedDrive.kind === 'folder' ? 'Google Drive Folder' : 'Google Drive Video'
        }
      } else if (!selectedDriveVideo) {
        showToast('Paste a Google Drive video/folder link or pick a video from your Drive connection.', 'error')
        return
      } else {
        resolvedVideoUrl =
          selectedDriveVideo.webViewLink ||
          `https://drive.google.com/file/d/${encodeURIComponent(selectedDriveVideo.id)}/view`
      }
    }

    if (testVideoProvider === 'external_url' && externalVideoUrl.trim() && !isValidSafeDriveOrVideoUrl(externalVideoUrl)) {
      showToast('External video URL must start with https://', 'error')
      return
    }
    setSavingTestimony(true)
    try {
      const res = await saveTestimonyDraft({
        authorId: user.id,
        existingId: testId,
        sourceJournalId: testSourceJournalId,
        title: testTitle,
        body: testBody,
        scriptureRef: testScripture,
        tags: testTags.split(',').map((t) => t.trim()).filter(Boolean),
        videoProvider: testVideoProvider,
        driveFileId: testVideoProvider === 'google_drive' ? resolvedDriveFileId : '',
        driveFileName: testVideoProvider === 'google_drive' ? resolvedDriveFileName : '',
        driveMimeType: testVideoProvider === 'google_drive' ? selectedDriveVideo?.mimeType || '' : '',
        driveThumbnailUrl: testVideoProvider === 'google_drive' ? selectedDriveVideo?.thumbnailLink || '' : '',
        videoUrl: testVideoProvider === 'none' ? '' : resolvedVideoUrl,
        explicitConsent,
        submitForModeration,
      })
      if (res.error) {
        showToast(res.error, 'error')
      } else {
        showToast(
          submitForModeration
            ? 'Testimony submitted for moderation review before becoming public.'
            : 'Private testimony draft saved.',
          'success'
        )
        setTestId(null)
        setTestSourceJournalId(null)
        setTestTitle('')
        setTestBody('')
        setTestScripture('')
        setTestTags('')
        setSelectedDriveVideo(null)
        setDriveShareLink('')
        setExternalVideoUrl('')
        setTestVideoProvider('none')
        setExplicitConsent(false)
        setTestimonies(await fetchUserTestimonies(user.id))
      }
    } finally {
      setSavingTestimony(false)
    }
  }

  const filteredEntries = useMemo(() => {
    const q = search.trim().toLowerCase()
    return [...entries]
      .filter((e) => {
        if (activeNotebook !== 'All' && e.notebookName !== activeNotebook) return false
        if (activeFolder !== 'All' && e.folderName !== activeFolder) return false
        if (filterType !== 'All' && e.entryType !== filterType) return false
        if (onlyFavourites && !e.isFavourite) return false
        if (onlyHandwritten && !e.drawingDataUrl) return false
        if (!q) return true
        return (
          e.title.toLowerCase().includes(q) ||
          e.body.toLowerCase().includes(q) ||
          e.scriptureRef.toLowerCase().includes(q) ||
          e.notebookName.toLowerCase().includes(q) ||
          e.tags.some((t) => t.toLowerCase().includes(q))
        )
      })
      .sort((a, b) => {
        if (sortOrder === 'oldest') return a.createdAt.localeCompare(b.createdAt)
        if (sortOrder === 'title_asc') return a.title.localeCompare(b.title)
        if (sortOrder === 'title_desc') return b.title.localeCompare(a.title)
        return b.createdAt.localeCompare(a.createdAt)
      })
  }, [entries, activeNotebook, activeFolder, filterType, onlyFavourites, onlyHandwritten, search, sortOrder])

  if (!user) {
    return (
      <EmptyState
        title="Sign in to open My Journal"
        description="Personal Bible journal entries, handwritten sketches, and testimony drafts are strictly private to your account."
      />
    )
  }

  return (
    <div className="max-w-7xl mx-auto space-y-6">
      {/* Header & Workspace Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-2">
            <BookHeart className="h-6 w-6 text-[#8B5CF6]" />
            Personal Bible Journal &amp; Testimonies
          </h1>
          <p className="text-xs sm:text-sm text-[var(--lc-text-muted)]">
            Private notebooks, rich notes, handwriting sketches, linked passages, offline sync, and optional moderated testimonies.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <div className="inline-flex rounded-xl border border-[var(--lc-border)] bg-[var(--lc-surface)] p-1">
            <button
              type="button"
              onClick={() => setSearchParams({})}
              className={`px-3 py-1.5 rounded-lg font-semibold ${
                activeMode === 'notes' ? 'bg-[#7041A5] text-white' : 'text-[var(--lc-text-muted)] hover:text-white'
              }`}
            >
              Private Notebooks ({entries.length})
            </button>
            <button
              type="button"
              onClick={() => setSearchParams({ tab: 'testimony' })}
              className={`px-3 py-1.5 rounded-lg font-semibold inline-flex items-center gap-1.5 ${
                activeMode === 'testimony' ? 'bg-[#7041A5] text-white' : 'text-[var(--lc-text-muted)] hover:text-white'
              }`}
            >
              <HeartHandshake className="h-3.5 w-3.5" /> Testimony &amp; Drive ({testimonies.length})
            </button>
          </div>
          {entries.length > 0 ? (
            <button
              type="button"
              onClick={exportJournalMarkdown}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--lc-border)] hover:border-[#8B5CF6] px-3.5 py-2 font-semibold"
            >
              <Download className="h-3.5 w-3.5 text-[#C4A5FF]" /> Export Markdown
            </button>
          ) : null}
        </div>
      </div>

      {activeMode === 'testimony' ? (
        /* TESTIMONY PUBLISHING + GOOGLE DRIVE SECTION (4.4) */
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 text-xs">
          <div className="lg:col-span-6 space-y-4">
            {/* Google Drive OAuth Panel */}
            <div className="lc-card p-5 space-y-3 border-[#8B5CF6]/35">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="font-bold text-sm flex items-center gap-2">
                    {driveState.status === 'connected' ? (
                      <Cloud className="h-4 w-4 text-emerald-400" />
                    ) : (
                      <CloudOff className="h-4 w-4 text-[var(--lc-text-muted)]" />
                    )}
                    Google Drive Video Connection
                  </h2>
                  <p className="text-[11px] text-[var(--lc-text-muted)]">
                    Minimal scope (<code>drive.file</code>). Only videos you explicitly upload or select here are accessible; private notes are never shared.
                  </p>
                </div>
                <span
                  className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold uppercase ${
                    driveState.status === 'connected'
                      ? 'bg-emerald-500/15 text-emerald-300'
                      : driveState.status === 'revoked'
                        ? 'bg-red-500/15 text-red-300'
                        : 'bg-zinc-700/60 text-zinc-300'
                  }`}
                >
                  {driveState.status.replace('_', ' ')}
                </span>
              </div>

              {driveState.status === 'not_configured' ? (
                <div className="rounded-xl border border-amber-500/35 bg-amber-500/10 p-3 text-xs text-amber-200 leading-relaxed">
                  Google Drive is currently unavailable. You can still write your testimony or attach a video link.
                </div>
              ) : (
                <div className="flex flex-wrap items-center gap-2">
                  {driveState.status !== 'connected' ? (
                    <button
                      type="button"
                      disabled={driveBusy}
                      onClick={() => void handleConnectDrive()}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#7041A5] to-[#8B5CF6] text-white px-4 py-2 font-semibold"
                    >
                      <Cloud className="h-3.5 w-3.5" />
                      {driveState.status === 'revoked' ? 'Reconnect Google Drive' : 'Connect Google Drive'}
                    </button>
                  ) : (
                    <>
                      <button
                        type="button"
                        disabled={driveBusy}
                        onClick={() => void handleRefreshDriveVideos()}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--lc-border)] hover:border-[#8B5CF6] px-3 py-2 font-semibold"
                      >
                        <RefreshCw className={`h-3.5 w-3.5 ${driveBusy ? 'animate-spin' : ''}`} /> Refresh Videos
                      </button>
                      <label className="inline-flex items-center gap-1.5 rounded-xl bg-[#7041A5] hover:bg-[#8B5CF6] text-white px-3 py-2 font-semibold cursor-pointer">
                        <Upload className="h-3.5 w-3.5" /> Upload Testimony Video
                        <input
                          type="file"
                          accept="video/*"
                          className="sr-only"
                          onChange={handleUploadDriveVideo}
                        />
                      </label>
                      <button
                        type="button"
                        onClick={() => {
                          setDriveState(disconnectGoogleDrive(user.id))
                          setDriveVideos([])
                          showToast('Disconnected Google Drive session.', 'info')
                        }}
                        className="rounded-xl border border-red-500/35 text-red-300 px-3 py-2 font-semibold"
                      >
                        Disconnect
                      </button>
                    </>
                  )}
                </div>
              )}

              {driveVideos.length > 0 ? (
                <div className="space-y-1.5 pt-2 border-t border-[var(--lc-border)]">
                  <p className="font-semibold text-[11px] text-[var(--lc-text-muted)]">Select an authorized Drive video:</p>
                  <div className="max-h-36 overflow-y-auto space-y-1">
                    {driveVideos.map((v) => (
                      <button
                        key={v.id}
                        type="button"
                        onClick={() => {
                          setSelectedDriveVideo(v)
                          setDriveShareLink(v.webViewLink || `https://drive.google.com/file/d/${v.id}/view`)
                          setTestVideoProvider('google_drive')
                        }}
                        className={`w-full text-left flex items-center justify-between gap-2 rounded-lg border px-2.5 py-2 ${
                          selectedDriveVideo?.id === v.id
                            ? 'border-[#8B5CF6] bg-[#7041A5]/25'
                            : 'border-[var(--lc-border)] bg-[var(--lc-bg)]'
                        }`}
                      >
                        <span className="inline-flex items-center gap-1.5 truncate">
                          <Video className="h-3.5 w-3.5 text-[#C4A5FF] shrink-0" />
                          <span className="truncate">{v.name}</span>
                        </span>
                        <span className="text-[10px] text-[var(--lc-text-muted)] shrink-0">Use Video</span>
                      </button>
                    ))}
                  </div>
                </div>
              ) : null}
            </div>

            {/* Testimony Composer */}
            <div className="lc-card p-5 space-y-3">
              <h2 className="font-bold text-sm">
                {testId ? 'Edit Testimony Draft' : 'Compose Testimony (Written or Video)'}
              </h2>
              <input
                value={testTitle}
                onChange={(e) => setTestTitle(e.target.value)}
                placeholder="Testimony headline (e.g. How God Restored Peace in Our Family)"
                className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2 text-sm"
              />
              <div className="grid grid-cols-2 gap-2">
                <input
                  value={testScripture}
                  onChange={(e) => setTestScripture(e.target.value)}
                  placeholder="Scripture Reference (optional)"
                  className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2"
                />
                <input
                  value={testTags}
                  onChange={(e) => setTestTags(e.target.value)}
                  placeholder="Tags (comma-separated)"
                  className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2"
                />
              </div>
              <AutoResizeTextarea
                minRows={5}
                value={testBody}
                onChange={(e) => setTestBody(e.target.value)}
                placeholder="Share your written testimony paragraphs clearly..."
                className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] p-3 text-sm"
              />

              <div className="space-y-2 rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] p-3">
                <p className="font-semibold">Optional Testimony Video</p>
                <div className="flex flex-wrap gap-2">
                  {(['none', 'google_drive', 'external_url'] as const).map((mode) => (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => setTestVideoProvider(mode)}
                      className={`rounded-lg px-2.5 py-1 font-semibold border ${
                        testVideoProvider === mode
                          ? 'bg-[#7041A5] border-[#8B5CF6] text-white'
                          : 'border-[var(--lc-border)]'
                      }`}
                    >
                      {mode === 'none' ? 'Written Only' : mode === 'google_drive' ? 'Google Drive Video' : 'HTTPS Video URL'}
                    </button>
                  ))}
                </div>
                {testVideoProvider === 'google_drive' ? (
                  <div className="space-y-2 pt-1">
                    <label className="block text-[11px] font-medium text-[var(--lc-text-muted)]">
                      Paste Google Drive video or shared folder link (e.g. drive.google.com/file/d/... or /drive/folders/...)
                    </label>
                    <input
                      type="text"
                      inputMode="url"
                      value={driveShareLink}
                      onChange={(e) => {
                        setDriveShareLink(e.target.value)
                        if (selectedDriveVideo) setSelectedDriveVideo(null)
                      }}
                      placeholder="https://drive.google.com/file/d/... or https://drive.google.com/drive/folders/..."
                      aria-label="Google Drive video or folder link"
                      className="w-full rounded-lg border border-[var(--lc-border)] bg-[var(--lc-surface)] px-3 py-1.5"
                    />
                    {(() => {
                      if (selectedDriveVideo) {
                        return (
                          <p className="text-[11px] text-[#C4A5FF]">
                            Selected Drive video: {selectedDriveVideo.name}
                          </p>
                        )
                      }
                      const trimmed = driveShareLink.trim()
                      if (!trimmed) {
                        return (
                          <p className="text-[11px] text-[var(--lc-text-muted)]">
                            Paste any Google Drive file/folder share link above, or pick/upload a video in the Google Drive panel.
                          </p>
                        )
                      }
                      const parsedDrive = parseGoogleDriveShareUrl(trimmed)
                      return parsedDrive.valid ? (
                        <p className="text-[11px] text-emerald-400 font-medium">
                          Valid Google Drive {parsedDrive.kind === 'folder' ? 'Folder' : 'Video'} link ready to attach.
                        </p>
                      ) : (
                        <p className="text-[11px] text-amber-300">{parsedDrive.error}</p>
                      )
                    })()}
                  </div>
                ) : null}
                {testVideoProvider === 'external_url' ? (
                  <input
                    value={externalVideoUrl}
                    onChange={(e) => setExternalVideoUrl(e.target.value)}
                    placeholder="https://..."
                    className="w-full rounded-lg border border-[var(--lc-border)] bg-[var(--lc-surface)] px-3 py-1.5"
                  />
                ) : null}
              </div>

              <label className="flex items-start gap-2 rounded-xl border border-[#8B5CF6]/35 bg-[#7041A5]/10 p-3 cursor-pointer">
                <input
                  type="checkbox"
                  checked={explicitConsent}
                  onChange={(e) => setExplicitConsent(e.target.checked)}
                  className="accent-[#8B5CF6] mt-0.5"
                />
                <span className="leading-relaxed">
                  <strong>Explicit Publishing Consent:</strong> I deliberately choose to publish this testimony for community encouragement after moderator approval. My private journal entries remain strictly private.
                </span>
              </label>

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={savingTestimony}
                  onClick={() => void handleSaveTestimony(false)}
                  className="flex-1 rounded-xl border border-[var(--lc-border)] hover:border-[#8B5CF6] py-2.5 font-semibold"
                >
                  Save Private Draft
                </button>
                <button
                  type="button"
                  disabled={savingTestimony}
                  onClick={() => void handleSaveTestimony(true)}
                  className="flex-1 rounded-xl bg-gradient-to-r from-[#7041A5] to-[#8B5CF6] text-white py-2.5 font-semibold disabled:opacity-50"
                >
                  {savingTestimony ? 'Saving...' : 'Submit for Moderation'}
                </button>
              </div>
            </div>
          </div>

          <div className="lg:col-span-6 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="font-bold text-sm">My Testimonies &amp; Publishing Status</h2>
              <Link to="/testimonies" className="inline-flex items-center gap-1 text-[#C4A5FF] hover:underline">
                View Public Testimonies <ExternalLink className="h-3 w-3" />
              </Link>
            </div>
            {testimonies.length === 0 ? (
              <EmptyState
                title="No testimony drafts yet"
                description="Write a testimony draft or promote a reflection explicitly from your Private Notebooks tab."
              />
            ) : (
              <div className="space-y-3">
                {testimonies.map((t) => (
                  <div key={t.id} className="lc-card p-4 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="font-bold text-sm">{t.title}</h3>
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold uppercase ${
                          t.is_published && t.moderation_status === 'approved'
                            ? 'bg-emerald-500/15 text-emerald-300'
                            : t.moderation_status === 'rejected'
                              ? 'bg-red-500/15 text-red-300'
                              : t.moderation_status === 'pending'
                                ? 'bg-amber-500/15 text-amber-300'
                                : 'bg-zinc-700 text-zinc-200'
                        }`}
                      >
                        {t.moderation_status}
                      </span>
                    </div>
                    <p className="text-zinc-300 whitespace-pre-line line-clamp-4">{t.body}</p>
                    {t.drive_file_name ? (
                      <p className="text-[11px] text-[#C4A5FF] inline-flex items-center gap-1">
                        <Video className="h-3.5 w-3.5" /> Drive video: {t.drive_file_name}
                      </p>
                    ) : null}
                    {t.reviewer_notes ? (
                      <p className="text-[11px] text-amber-200 bg-amber-500/10 rounded-lg px-2.5 py-1.5">
                        Moderator note: {t.reviewer_notes}
                      </p>
                    ) : null}
                    <div className="flex flex-wrap gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => {
                          setTestId(t.id)
                          setTestSourceJournalId(t.source_journal_id ?? null)
                          setTestTitle(t.title)
                          setTestBody(t.body)
                          setTestScripture(t.scripture_ref)
                          setTestTags(t.tags.join(', '))
                          setTestVideoProvider(t.video_provider)
                          setExternalVideoUrl(t.video_provider === 'external_url' ? t.video_url : '')
                          setDriveShareLink(
                            t.video_provider === 'google_drive'
                              ? t.video_url ||
                                  (t.drive_file_id
                                    ? `https://drive.google.com/file/d/${t.drive_file_id}/view`
                                    : '')
                              : ''
                          )
                          setExplicitConsent(t.explicit_consent)
                          if (t.drive_file_id) {
                            setSelectedDriveVideo({
                              id: t.drive_file_id,
                              name: t.drive_file_name,
                              mimeType: t.drive_mime_type,
                            })
                          }
                        }}
                        className="rounded-lg border border-[var(--lc-border)] hover:border-[#8B5CF6] px-2.5 py-1 font-semibold"
                      >
                        Edit
                      </button>
                      {t.is_published || t.moderation_status === 'pending' ? (
                        <button
                          type="button"
                          onClick={async () => {
                            const res = await withdrawOrDeleteTestimony({
                              userId: user.id,
                              testimonyId: t.id,
                              mode: 'unpublish_to_draft',
                            })
                            if (res.error) showToast(res.error, 'error')
                            else {
                              showToast('Withdrawn back to private draft.', 'info')
                              setTestimonies(await fetchUserTestimonies(user.id))
                            }
                          }}
                          className="rounded-lg border border-[var(--lc-border)] px-2.5 py-1 font-semibold"
                        >
                          Make Private Draft
                        </button>
                      ) : null}
                      <button
                        type="button"
                        onClick={async () => {
                          const res = await withdrawOrDeleteTestimony({
                            userId: user.id,
                            testimonyId: t.id,
                            mode: 'delete',
                          })
                          if (res.error) showToast(res.error, 'error')
                          else {
                            showToast('Testimony deleted.', 'info')
                            setTestimonies(await fetchUserTestimonies(user.id))
                          }
                        }}
                        className="rounded-lg border border-red-500/35 text-red-300 px-2.5 py-1 font-semibold"
                      >
                        Delete
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      ) : (
        /* SAMSUNG-NOTES-INSPIRED PRIVATE JOURNAL WORKSPACE */
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 text-xs">
          {/* Notebooks & Folders Left Binder */}
          <aside className="lg:col-span-3 space-y-4">
            <div className="lc-card p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="font-bold text-sm flex items-center gap-1.5">
                  <Notebook className="h-4 w-4 text-[#C4A5FF]" /> Notebooks
                </h2>
                <button
                  type="button"
                  onClick={resetForm}
                  className="inline-flex items-center gap-1 rounded-lg bg-[#7041A5] text-white px-2.5 py-1 font-semibold"
                >
                  <Plus className="h-3 w-3" /> New
                </button>
              </div>

              <div className="space-y-1">
                <button
                  type="button"
                  onClick={() => {
                    setActiveNotebook('All')
                    setOnlyFavourites(false)
                    setOnlyHandwritten(false)
                  }}
                  className={`w-full text-left flex items-center justify-between rounded-lg px-2.5 py-1.5 font-semibold ${
                    activeNotebook === 'All' && !onlyFavourites && !onlyHandwritten
                      ? 'bg-[#7041A5] text-white border border-[#8B5CF6]'
                      : 'hover:bg-[var(--lc-surface-hover)] text-[var(--lc-text-muted)] hover:text-[var(--lc-text)]'
                  }`}
                >
                  <span>All Notes</span>
                  <span>{entries.length}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setOnlyFavourites((v) => !v)}
                  className={`w-full text-left flex items-center justify-between rounded-lg px-2.5 py-1.5 font-semibold ${
                    onlyFavourites ? 'bg-amber-500/20 text-amber-400 border border-amber-500/45' : 'hover:bg-[var(--lc-surface-hover)] text-[var(--lc-text-muted)] hover:text-[var(--lc-text)]'
                  }`}
                >
                  <span className="inline-flex items-center gap-1.5">
                    <Star className="h-3.5 w-3.5" /> Favourites
                  </span>
                  <span>{entries.filter((e) => e.isFavourite).length}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setOnlyHandwritten((v) => !v)}
                  className={`w-full text-left flex items-center justify-between rounded-lg px-2.5 py-1.5 font-semibold ${
                    onlyHandwritten ? 'bg-[#7041A5] text-white border border-[#8B5CF6]' : 'hover:bg-[var(--lc-surface-hover)] text-[var(--lc-text-muted)] hover:text-[var(--lc-text)]'
                  }`}
                >
                  <span className="inline-flex items-center gap-1.5">
                    <PenTool className="h-3.5 w-3.5" /> Handwritten Notes
                  </span>
                  <span>{entries.filter((e) => Boolean(e.drawingDataUrl)).length}</span>
                </button>
              </div>

              <div className="pt-2 border-t border-[var(--lc-border)] space-y-1">
                {notebooks.map((nb) => {
                  const count = entries.filter((e) => e.notebookName === nb).length
                  return (
                    <button
                      key={nb}
                      type="button"
                      onClick={() => setActiveNotebook(activeNotebook === nb ? 'All' : nb)}
                      className={`w-full text-left flex items-center justify-between rounded-lg px-2.5 py-1.5 ${
                        activeNotebook === nb
                          ? 'bg-[#7041A5] text-white border border-[#8B5CF6] font-semibold'
                          : 'hover:bg-[var(--lc-surface-hover)] text-[var(--lc-text-muted)] hover:text-[var(--lc-text)]'
                      }`}
                    >
                      <span className="truncate">{nb}</span>
                      <span>{count}</span>
                    </button>
                  )
                })}
              </div>

              <div className="flex gap-1.5 pt-1">
                <input
                  value={customNotebookInput}
                  onChange={(e) => setCustomNotebookInput(e.target.value)}
                  placeholder="New notebook..."
                  className="flex-1 min-w-0 rounded-lg border border-[var(--lc-border)] bg-[var(--lc-bg)] px-2.5 py-1.5"
                />
                <button
                  type="button"
                  onClick={() => {
                    const clean = customNotebookInput.trim()
                    if (!clean) return
                    setCustomNotebooks((p) => Array.from(new Set([...p, clean])))
                    setNotebookName(clean)
                    setActiveNotebook(clean)
                    setCustomNotebookInput('')
                  }}
                  title="Add notebook"
                  className="rounded-lg border border-[var(--lc-border)] hover:border-[#8B5CF6] px-2.5 py-1.5"
                >
                  <FolderPlus className="h-3.5 w-3.5" />
                </button>
              </div>

              <div className="pt-2 border-t border-[var(--lc-border)] space-y-1">
                <p className="text-[10px] font-bold uppercase text-[var(--lc-text-muted)] flex items-center gap-1">
                  <Folder className="h-3 w-3" /> Folders
                </p>
                <div className="flex flex-wrap gap-1">
                  <button
                    type="button"
                    onClick={() => setActiveFolder('All')}
                    className={`rounded-md px-2 py-0.5 text-[11px] border ${
                      activeFolder === 'All' ? 'bg-[#7041A5] border-[#8B5CF6] text-white' : 'border-[var(--lc-border)]'
                    }`}
                  >
                    All
                  </button>
                  {folders.map((f) => (
                    <button
                      key={f}
                      type="button"
                      onClick={() => setActiveFolder(activeFolder === f ? 'All' : f)}
                      className={`rounded-md px-2 py-0.5 text-[11px] border ${
                        activeFolder === f ? 'bg-[#7041A5] border-[#8B5CF6] text-white' : 'border-[var(--lc-border)]'
                      }`}
                    >
                      {f}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </aside>

          {/* Rich Editor + Handwriting + Attachments */}
          <form onSubmit={handleSaveEntry} className="lg:col-span-5 lc-card p-5 space-y-3 h-fit">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="font-bold text-sm">{editingId ? 'Edit Journal Note' : 'New Private Journal Note'}</h2>
                {autosaveNote ? (
                  <p className="text-[10px] text-emerald-300 inline-flex items-center gap-1">
                    <CheckCircle2 className="h-3 w-3" /> {autosaveNote}
                  </p>
                ) : null}
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setIsFavourite((v) => !v)}
                  aria-label="Toggle favourite note"
                  className={`p-1.5 rounded-lg border ${
                    isFavourite ? 'border-amber-400/50 bg-amber-500/15 text-amber-300' : 'border-[var(--lc-border)]'
                  }`}
                >
                  <Star className={`h-3.5 w-3.5 ${isFavourite ? 'fill-current' : ''}`} />
                </button>
                {editingId ? (
                  <button
                    type="button"
                    onClick={resetForm}
                    className="inline-flex items-center gap-1 text-[11px] text-[var(--lc-text-muted)] hover:text-white"
                  >
                    <X className="h-3 w-3" /> Cancel
                  </button>
                ) : null}
              </div>
            </div>

            <input
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Note title (e.g. Morning Meditation on Psalm 23)"
              className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2 text-sm font-semibold"
            />

            <div className="grid grid-cols-3 gap-2">
              <select
                aria-label="Note category"
                value={entryType}
                onChange={(e) => setEntryType(e.target.value as JournalEntryRecord['entryType'])}
                className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-2.5 py-2"
              >
                <option value="reflection">Reflection</option>
                <option value="prayer">Prayer Note</option>
                <option value="sermon_note">Sermon Note</option>
                <option value="study">Bible Study</option>
              </select>
              <select
                aria-label="Notebook"
                value={notebookName}
                onChange={(e) => setNotebookName(e.target.value)}
                className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-2.5 py-2"
              >
                {notebooks.map((nb) => (
                  <option key={nb} value={nb}>
                    {nb}
                  </option>
                ))}
              </select>
              <select
                aria-label="Folder"
                value={folderName}
                onChange={(e) => setFolderName(e.target.value)}
                className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-2.5 py-2"
              >
                {folders.map((f) => (
                  <option key={f} value={f}>
                    {f}
                  </option>
                ))}
              </select>
            </div>

            {/* Linked Bible Passage Picker */}
            <div className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] p-2.5 space-y-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <select
                  aria-label="Bible book"
                  value={pickerBook}
                  onChange={(e) => {
                    const nextBook = e.target.value
                    setPickerBook(nextBook)
                    setPickerChapter((cur) => clampJournalChapter(nextBook, cur))
                  }}
                  className="rounded-lg border border-[var(--lc-border)] bg-[var(--lc-surface)] px-2 py-1 flex-1 min-w-[110px]"
                >
                  {BIBLE_BOOKS.map((b) => (
                    <option key={b.id} value={b.name}>
                      {b.name}
                    </option>
                  ))}
                </select>
                <select
                  aria-label="Chapter"
                  value={clampJournalChapter(pickerBook, pickerChapter)}
                  onChange={(e) => setPickerChapter(clampJournalChapter(pickerBook, Number(e.target.value)))}
                  className="w-24 rounded-lg border border-[var(--lc-border)] bg-[var(--lc-surface)] px-2 py-1"
                >
                  {Array.from({ length: getBookChaptersCount(pickerBook) }, (_, idx) => idx + 1).map((ch) => (
                    <option key={ch} value={ch}>
                      Ch. {ch}
                    </option>
                  ))}
                </select>
                <input
                  value={pickerVerse}
                  onChange={(e) => setPickerVerse(e.target.value)}
                  placeholder="Verses"
                  className="w-20 rounded-lg border border-[var(--lc-border)] bg-[var(--lc-surface)] px-2 py-1"
                />
                <button
                  type="button"
                  onClick={addLinkedPassage}
                  className="inline-flex items-center gap-1 rounded-lg bg-[#7041A5] hover:bg-[#8B5CF6] text-white px-2.5 py-1 font-semibold"
                >
                  <Link2 className="h-3 w-3" /> Link
                </button>
              </div>
              <input
                value={scriptureRef}
                onChange={(e) => setScriptureRef(e.target.value)}
                placeholder="Primary scripture ref (e.g. Psalm 23:1-6)"
                className="w-full rounded-lg border border-[var(--lc-border)] bg-[var(--lc-surface)] px-2.5 py-1.5"
              />
              {linkedPassages.length > 0 ? (
                <div className="flex flex-wrap gap-1">
                  {linkedPassages.map((lp) => (
                    <span
                      key={lp.label}
                      className="inline-flex items-center gap-1 rounded-full bg-[#7041A5]/25 border border-[#8B5CF6]/45 px-2 py-0.5 text-[10px] text-[#E2D4FF]"
                    >
                      <BookOpen className="h-2.5 w-2.5" /> {lp.label}
                      <button
                        type="button"
                        onClick={() => setLinkedPassages((p) => p.filter((x) => x.label !== lp.label))}
                        aria-label={`Remove ${lp.label}`}
                      >
                        <X className="h-2.5 w-2.5" />
                      </button>
                    </span>
                  ))}
                </div>
              ) : null}
            </div>

            {/* Rich Text Formatting Toolbar */}
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center gap-1 rounded-t-xl border border-b-0 border-[var(--lc-border)] bg-[var(--lc-bg)] px-2 py-1.5">
                <button type="button" onClick={() => applyRichCommand('bold')} title="Bold" className="p-1.5 rounded hover:bg-white/10">
                  <Bold className="h-3.5 w-3.5" />
                </button>
                <button type="button" onClick={() => applyRichCommand('italic')} title="Italic" className="p-1.5 rounded hover:bg-white/10">
                  <Italic className="h-3.5 w-3.5" />
                </button>
                <button type="button" onClick={() => applyRichCommand('underline')} title="Underline" className="p-1.5 rounded hover:bg-white/10">
                  <Underline className="h-3.5 w-3.5" />
                </button>
                <button type="button" onClick={() => applyRichCommand('formatBlock', 'H2')} title="Heading" className="p-1.5 rounded hover:bg-white/10">
                  <Heading2 className="h-3.5 w-3.5" />
                </button>
                <button type="button" onClick={() => applyRichCommand('formatBlock', 'BLOCKQUOTE')} title="Quote" className="p-1.5 rounded hover:bg-white/10">
                  <Quote className="h-3.5 w-3.5" />
                </button>
                <button type="button" onClick={() => applyRichCommand('insertUnorderedList')} title="Bullet List" className="p-1.5 rounded hover:bg-white/10">
                  <List className="h-3.5 w-3.5" />
                </button>
                <button type="button" onClick={() => applyRichCommand('hiliteColor', '#7041A5')} title="Highlight" className="p-1.5 rounded hover:bg-white/10">
                  <Highlighter className="h-3.5 w-3.5" />
                </button>
                <div className="ml-auto flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => setShowSketchPad((v) => !v)}
                    className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-semibold ${
                      showSketchPad ? 'bg-[#7041A5] text-white' : 'border border-[var(--lc-border)]'
                    }`}
                  >
                    <PenTool className="h-3 w-3" /> Draw
                  </button>
                  <label className="inline-flex items-center gap-1 rounded-lg border border-[var(--lc-border)] px-2 py-1 text-[11px] font-semibold cursor-pointer hover:border-[#8B5CF6]">
                    <ImagePlus className="h-3 w-3" /> Image
                    <input type="file" accept="image/*" className="sr-only" onChange={handleImageAttachment} />
                  </label>
                </div>
              </div>

              <div
                ref={editorRef}
                contentEditable
                suppressContentEditableWarning
                aria-label="Rich journal editor"
                onInput={(e) => {
                  const nextHtml = sanitizeJournalHtml(e.currentTarget.innerHTML)
                  setBodyHtml(nextHtml)
                  setPlainBody(stripHtmlToText(nextHtml))
                }}
                className="min-h-[160px] max-h-[320px] overflow-y-auto rounded-b-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] p-3 text-sm leading-relaxed focus:outline-none focus:border-[#8B5CF6]"
              />
            </div>

            {showSketchPad ? (
              <HandwritingPad
                initialDataUrl={drawingDataUrl}
                onSaveDrawing={(png) => {
                  setDrawingDataUrl(png)
                  showToast('Handwritten sketch attached to note.', 'success')
                }}
                onClearDrawing={() => setDrawingDataUrl('')}
              />
            ) : null}

            {drawingDataUrl && !showSketchPad ? (
              <div className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] p-2 space-y-1">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-[#C4A5FF] font-semibold">Handwritten Sketch Attached</span>
                  <button type="button" onClick={() => setShowSketchPad(true)} className="hover:underline">
                    Edit Drawing
                  </button>
                </div>
                <img src={drawingDataUrl} alt="Handwritten note sketch" className="w-full h-24 object-contain rounded-lg bg-[#121118]" />
              </div>
            ) : null}

            {attachments.length > 0 ? (
              <div className="grid grid-cols-3 gap-2">
                {attachments.map((att) => (
                  <div key={att.id} className="relative rounded-lg border border-[var(--lc-border)] overflow-hidden bg-[var(--lc-bg)] p-1">
                    {att.kind === 'image' ? (
                      <img src={att.url} alt={att.name} className="h-16 w-full object-cover rounded" />
                    ) : (
                      <p className="truncate p-2 text-[10px]">{att.name}</p>
                    )}
                    <button
                      type="button"
                      onClick={() => setAttachments((p) => p.filter((x) => x.id !== att.id))}
                      aria-label={`Remove ${att.name}`}
                      className="absolute top-1 right-1 rounded-full bg-black/75 p-0.5 text-white"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </div>
                ))}
              </div>
            ) : null}

            <input
              value={tagsInput}
              onChange={(e) => setTagsInput(e.target.value)}
              placeholder="Tags (comma-separated, e.g. grace, healing, youth)"
              className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2"
            />

            <label className="flex items-center gap-2 cursor-pointer text-[11px]">
              <input
                type="checkbox"
                checked={isPrivate}
                onChange={(e) => setIsPrivate(e.target.checked)}
                className="accent-[#7041A5]"
              />
              <Lock className="h-3.5 w-3.5 text-[#C4A5FF]" />
              <span>Keep strictly private to my account (enforced by account RLS)</span>
            </label>

            <button
              type="submit"
              disabled={saving}
              className="w-full inline-flex items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-[#7041A5] to-[#8B5CF6] text-white py-2.5 font-semibold disabled:opacity-50"
            >
              {editingId ? <Save className="h-4 w-4" /> : <Plus className="h-4 w-4" />}
              {saving ? 'Saving...' : editingId ? 'Save & Sync Note' : 'Save Private Journal Note'}
            </button>
          </form>

          {/* Notes List */}
          <div className="lg:col-span-4 space-y-3">
            <div className="lc-card p-3 flex flex-wrap gap-2">
              <div className="relative flex-1 min-w-[140px]">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[var(--lc-text-muted)]" />
                <input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search notes, tags, books..."
                  className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] pl-8 pr-3 py-2"
                />
              </div>
              <select
                aria-label="Filter journal type"
                value={filterType}
                onChange={(e) => setFilterType(e.target.value)}
                className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-2.5 py-2"
              >
                <option value="All">All Types</option>
                <option value="reflection">Reflections</option>
                <option value="prayer">Prayers</option>
                <option value="sermon_note">Sermons</option>
                <option value="study">Studies</option>
              </select>
              <select
                aria-label="Sort journal entries"
                value={sortOrder}
                onChange={(e) => setSortOrder(e.target.value as 'newest' | 'oldest' | 'title_asc' | 'title_desc')}
                className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-2.5 py-2 font-semibold"
              >
                <option value="newest">Newest</option>
                <option value="oldest">Oldest</option>
                <option value="title_asc">A → Z</option>
                <option value="title_desc">Z → A</option>
              </select>
            </div>

            {loading ? (
              <LoadingState label="Loading your private journal..." />
            ) : filteredEntries.length === 0 ? (
              <EmptyState
                title="No journal notes in this view"
                description="Write a rich note, sketch with the handwriting pad, or switch notebook filters."
              />
            ) : (
              <div className="space-y-3 max-h-[780px] overflow-y-auto pr-1">
                {filteredEntries.map((entry) => (
                  <div key={entry.id} className="lc-card p-4 space-y-2.5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <h3 className="font-bold text-sm truncate">{entry.title}</h3>
                        <p className="text-[11px] text-[#C4A5FF] truncate">
                          {entry.notebookName} • {entry.folderName}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleToggleEntryFavourite(entry)}
                        aria-label="Favourite entry"
                        className={entry.isFavourite ? 'text-amber-300' : 'text-[var(--lc-text-muted)]'}
                      >
                        <Star className={`h-4 w-4 ${entry.isFavourite ? 'fill-current' : ''}`} />
                      </button>
                    </div>

                    {entry.scriptureRef ? (
                      <Link
                        to={`/bible?search=${encodeURIComponent(entry.scriptureRef)}`}
                        className="inline-flex items-center gap-1 rounded-full bg-[#7041A5]/20 border border-[#8B5CF6]/40 px-2.5 py-0.5 text-[10px] text-[#E2D4FF] hover:underline"
                      >
                        <BookOpen className="h-2.5 w-2.5" /> {entry.scriptureRef}
                      </Link>
                    ) : null}

                    <p className="text-xs text-zinc-200 whitespace-pre-line line-clamp-4 leading-relaxed">
                      {entry.body}
                    </p>

                    {entry.drawingDataUrl ? (
                      <img
                        src={entry.drawingDataUrl}
                        alt="Sketch preview"
                        className="w-full h-24 object-contain rounded-lg border border-[var(--lc-border)] bg-[#121118]"
                      />
                    ) : null}

                    <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-[var(--lc-border)]">
                      <button
                        type="button"
                        onClick={() => startEditingEntry(entry)}
                        className="inline-flex items-center gap-1 rounded-lg border border-[var(--lc-border)] hover:border-[#8B5CF6] px-2 py-1 font-semibold"
                      >
                        <Edit3 className="h-3 w-3" /> Open
                      </button>
                      <button
                        type="button"
                        onClick={() => void turnEntryIntoSlides(entry)}
                        className="inline-flex items-center gap-1 rounded-lg border border-[var(--lc-border)] hover:border-[#8B5CF6] px-2 py-1 font-semibold"
                      >
                        <Presentation className="h-3 w-3 text-[#C4A5FF]" /> Slides
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setTestSourceJournalId(entry.id)
                          setTestTitle(entry.title)
                          setTestBody(entry.body)
                          setTestScripture(entry.scriptureRef)
                          setTestTags(entry.tags.join(', '))
                          setExplicitConsent(false)
                          setSearchParams({ tab: 'testimony' })
                        }}
                        className="inline-flex items-center gap-1 rounded-lg border border-[#8B5CF6]/40 text-[#C4A5FF] px-2 py-1 font-semibold"
                      >
                        <Share2 className="h-3 w-3" /> Testimony Draft
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDeleteEntry(entry.id)}
                        aria-label={`Delete ${entry.title}`}
                        className="ml-auto rounded-lg border border-red-500/35 text-red-300 p-1 hover:bg-red-500/15"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
