import { useCallback, useEffect, useMemo, useState, type ChangeEvent, type FormEvent } from 'react'
import {
  AlertTriangle,
  CheckCircle2,
  Headphones,
  Loader2,
  Music2,
  RefreshCw,
  Search,
  Trash2,
  Upload,
} from 'lucide-react'
import type { PrayerItem } from '../../data/seedPrayers'
import { fetchPrayerCatalog } from '../../services/prayerStore'
import {
  fetchAdminPrayerAudioLibrary,
  probeAudioDurationSeconds,
  removePrayerAudioRecording,
  uploadAndAssignPrayerAudio,
  validatePrayerAudioFile,
  type AdminPrayerAudioRecord,
} from '../../services/prayerAudioStore'

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '—'
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

function formatSec(sec: number): string {
  if (!sec || sec <= 0) return '—'
  const m = Math.floor(sec / 60)
  const s = Math.round(sec % 60)
  return `${m}:${String(s).padStart(2, '0')}`
}

export function PrayerAudioLibraryPanel({
  actorId,
  isSuperAdmin,
  onToast,
}: {
  actorId: string
  isSuperAdmin: boolean
  onToast: (msg: string) => void
}) {
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [backendReady, setBackendReady] = useState(false)
  const [prayers, setPrayers] = useState<PrayerItem[]>([])
  const [recordings, setRecordings] = useState<AdminPrayerAudioRecord[]>([])

  // Filter / Search
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState<'all' | 'has_audio' | 'missing_audio'>('all')
  const [langFilter, setLangFilter] = useState('All')

  // Upload & Assignment Form
  const [selectedPrayerKey, setSelectedPrayerKey] = useState('')
  const [language, setLanguage] = useState('English')
  const [recordingTitle, setRecordingTitle] = useState('')
  const [speakerLabel, setSpeakerLabel] = useState('')
  const [stagedFile, setStagedFile] = useState<File | null>(null)
  const [stagedPreviewUrl, setStagedPreviewUrl] = useState('')
  const [stagedDuration, setStagedDuration] = useState(0)

  const [confirmRemove, setConfirmRemove] = useState<AdminPrayerAudioRecord | null>(null)

  const loadLibrary = useCallback(async () => {
    setLoading(true)
    try {
      const [catalog, audioLib] = await Promise.all([
        fetchPrayerCatalog(true),
        fetchAdminPrayerAudioLibrary(),
      ])
      setPrayers(catalog.prayers)
      setRecordings(audioLib.records)
      setBackendReady(audioLib.backendReady)
      setSelectedPrayerKey((prev) => prev || catalog.prayers[0]?.id || '')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadLibrary()
  }, [loadLibrary])

  useEffect(() => {
    return () => {
      if (stagedPreviewUrl) URL.revokeObjectURL(stagedPreviewUrl)
    }
  }, [stagedPreviewUrl])

  const recordingMapByPrayer = useMemo(() => {
    const map = new Map<string, AdminPrayerAudioRecord[]>()
    for (const r of recordings) {
      const list = map.get(r.prayer_key) ?? []
      list.push(r)
      map.set(r.prayer_key, list)
    }
    return map
  }, [recordings])

  const selectedPrayerObj = useMemo(
    () => prayers.find((p) => p.id === selectedPrayerKey || p.slug === selectedPrayerKey) || null,
    [prayers, selectedPrayerKey]
  )

  const existingMatchForTarget = useMemo(() => {
    const key = selectedPrayerObj?.id || selectedPrayerKey
    return (
      recordings.find(
        (r) =>
          r.prayer_key === key &&
          r.language.toLowerCase() === (language.trim() || 'English').toLowerCase()
      ) ?? null
    )
  }, [recordings, selectedPrayerObj, selectedPrayerKey, language])

  const handleStageAudioFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    const check = validatePrayerAudioFile(file)
    if (!check.ok) {
      onToast(check.error || 'Unsupported audio format.')
      return
    }
    if (stagedPreviewUrl) URL.revokeObjectURL(stagedPreviewUrl)
    const objUrl = URL.createObjectURL(file)
    setStagedFile(file)
    setStagedPreviewUrl(objUrl)
    if (!recordingTitle.trim() && selectedPrayerObj) {
      setRecordingTitle(selectedPrayerObj.title)
    }
    const dur = await probeAudioDurationSeconds(objUrl)
    setStagedDuration(dur)
  }

  const handleUploadSubmit = async (e: FormEvent) => {
    e.preventDefault()
    if (!stagedFile || !selectedPrayerKey) {
      onToast('Choose a target prayer and upload an MP3, WAV, M4A, or OGG file.')
      return
    }
    setBusy(true)
    try {
      const res = await uploadAndAssignPrayerAudio({
        file: stagedFile,
        prayerKey: selectedPrayerObj?.id || selectedPrayerKey,
        prayerId: selectedPrayerObj?.id || null,
        title: recordingTitle.trim() || selectedPrayerObj?.title || stagedFile.name,
        language: language.trim() || 'English',
        speakerLabel: speakerLabel.trim(),
        durationSeconds: stagedDuration,
        actorId,
        existingRecord: existingMatchForTarget,
      })
      if (res.error) {
        onToast(res.error)
      } else {
        onToast(
          existingMatchForTarget
            ? 'Replaced prayer audio recording successfully.'
            : 'Uploaded and assigned prayer audio recording.'
        )
        if (stagedPreviewUrl) URL.revokeObjectURL(stagedPreviewUrl)
        setStagedFile(null)
        setStagedPreviewUrl('')
        setStagedDuration(0)
        setRecordingTitle('')
        setSpeakerLabel('')
        await loadLibrary()
      }
    } finally {
      setBusy(false)
    }
  }

  const handleConfirmedDelete = async () => {
    if (!confirmRemove) return
    setBusy(true)
    try {
      const res = await removePrayerAudioRecording(confirmRemove)
      if (res.error) {
        onToast(res.error)
      } else {
        onToast(`Removed recording "${confirmRemove.title || confirmRemove.file_name}".`)
        setConfirmRemove(null)
        await loadLibrary()
      }
    } finally {
      setBusy(false)
    }
  }

  const filteredPrayers = useMemo(() => {
    const q = search.trim().toLowerCase()
    return prayers.filter((p) => {
      const tracks = recordingMapByPrayer.get(p.id) || recordingMapByPrayer.get(p.slug) || []
      if (statusFilter === 'has_audio' && tracks.length === 0) return false
      if (statusFilter === 'missing_audio' && tracks.length > 0) return false
      if (langFilter !== 'All' && p.language.toLowerCase() !== langFilter.toLowerCase()) return false
      if (!q) return true
      return (
        p.title.toLowerCase().includes(q) ||
        p.language.toLowerCase().includes(q) ||
        tracks.some((t) => t.file_name.toLowerCase().includes(q) || t.speaker_label.toLowerCase().includes(q))
      )
    })
  }, [prayers, recordingMapByPrayer, search, statusFilter, langFilter])

  const prayersWithAudioCount = useMemo(
    () => prayers.filter((p) => (recordingMapByPrayer.get(p.id)?.length || 0) > 0).length,
    [prayers, recordingMapByPrayer]
  )
  const languages = useMemo(
    () => ['All', ...Array.from(new Set(prayers.map((p) => p.language).filter(Boolean)))],
    [prayers]
  )

  if (!isSuperAdmin) {
    return (
      <div className="lc-card p-6 text-xs text-[var(--lc-text-muted)]">
        Prayer Audio Library uploads and replacements are restricted strictly to the permanent Owner and active Superadmins.
      </div>
    )
  }

  if (loading) {
    return (
      <div className="lc-card p-6 flex items-center gap-2 text-xs text-[var(--lc-text-muted)]">
        <Loader2 className="h-4 w-4 animate-spin text-[#8B5CF6]" /> Loading Prayer Audio Library...
      </div>
    )
  }

  return (
    <div className="space-y-6 text-xs">
      {/* Status Banner */}
      <div className="lc-card p-5 border-[#8B5CF6]/35 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold flex items-center gap-2">
              <Headphones className="h-4 w-4 text-[#C4A5FF]" />
              Prayer Audio Library (Studio Recordings)
            </h2>
            <p className="text-[var(--lc-text-muted)] mt-0.5">
              Upload real MP3, WAV, M4A, OGG, AAC, or WebM prayer recordings stored in the restricted <code>prayer-audio</code> Supabase bucket. Only Owners and Superadmins can upload, replace, or remove recordings.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded-xl border border-emerald-500/35 bg-emerald-500/10 text-emerald-300 px-3 py-1.5 font-semibold">
              With Audio: {prayersWithAudioCount}
            </span>
            <span className="rounded-xl border border-amber-500/35 bg-amber-500/10 text-amber-200 px-3 py-1.5 font-semibold">
              Missing Audio: {Math.max(0, prayers.length - prayersWithAudioCount)}
            </span>
          </div>
        </div>

        {!backendReady ? (
          <div className="rounded-xl border border-amber-500/35 bg-amber-500/10 px-3.5 py-2.5 text-[11px] text-amber-200 flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span>
              Database table <code>prayer_audio_recordings</code> / bucket <code>prayer-audio</code> awaits execution of Migration 025 in Supabase SQL Editor. Previewing staged local audio works immediately.
            </span>
          </div>
        ) : null}
      </div>

      {/* Upload & Preview Form + Assignment Status List */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <form onSubmit={handleUploadSubmit} className="lg:col-span-5 lc-card p-5 space-y-3 h-fit">
          <h3 className="font-bold text-sm flex items-center gap-2">
            <Upload className="h-4 w-4 text-[#C4A5FF]" />
            {existingMatchForTarget ? 'Replace Prayer Recording' : 'Upload & Assign Audio'}
          </h3>

          <label className="block space-y-1">
            <span className="font-semibold text-[var(--lc-text-muted)]">Target Prayer</span>
            <select
              value={selectedPrayerKey}
              onChange={(e) => {
                const nextKey = e.target.value
                setSelectedPrayerKey(nextKey)
                const match = prayers.find((p) => p.id === nextKey)
                if (match) {
                  setLanguage(match.language || 'English')
                  if (!recordingTitle.trim()) setRecordingTitle(match.title)
                }
              }}
              className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2"
            >
              {prayers.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.title} ({p.language})
                </option>
              ))}
            </select>
          </label>

          <div className="grid grid-cols-2 gap-2">
            <label className="block space-y-1">
              <span className="font-semibold text-[var(--lc-text-muted)]">Audio Language</span>
              <input
                required
                value={language}
                onChange={(e) => setLanguage(e.target.value)}
                placeholder="English, Konkani, Hindi"
                className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2"
              />
            </label>
            <label className="block space-y-1">
              <span className="font-semibold text-[var(--lc-text-muted)]">Narrator / Label</span>
              <input
                value={speakerLabel}
                onChange={(e) => setSpeakerLabel(e.target.value)}
                placeholder="e.g. Fr. John / Sarah"
                className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2"
              />
            </label>
          </div>

          <label className="block space-y-1">
            <span className="font-semibold text-[var(--lc-text-muted)]">Recording Title</span>
            <input
              value={recordingTitle}
              onChange={(e) => setRecordingTitle(e.target.value)}
              placeholder={selectedPrayerObj?.title || 'Title shown inside player'}
              className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2"
            />
          </label>

          {existingMatchForTarget ? (
            <div className="rounded-xl border border-amber-500/35 bg-amber-500/10 p-2.5 text-[11px] text-amber-200 flex items-center gap-2">
              <RefreshCw className="h-3.5 w-3.5 shrink-0" />
              <span>
                An active <strong>{existingMatchForTarget.language}</strong> track ({existingMatchForTarget.file_name}) exists. Saving a new file will cleanly replace it.
              </span>
            </div>
          ) : null}

          <label className="flex flex-col items-center justify-center rounded-xl border-2 border-dashed border-[#8B5CF6]/45 bg-[#7041A5]/10 hover:bg-[#7041A5]/20 p-4 cursor-pointer text-center gap-1.5 transition">
            <Music2 className="h-5 w-5 text-[#C4A5FF]" />
            <span className="font-semibold">
              {stagedFile ? stagedFile.name : 'Choose MP3, WAV, M4A, OGG, AAC or WebM (max 25 MB)'}
            </span>
            {stagedFile ? (
              <span className="text-[11px] text-[var(--lc-text-muted)]">
                {formatBytes(stagedFile.size)} • Duration {formatSec(stagedDuration)}
              </span>
            ) : null}
            <input
              type="file"
              accept=".mp3,.wav,.m4a,.mp4,.ogg,.aac,.webm,audio/*"
              onChange={(e) => void handleStageAudioFile(e)}
              className="sr-only"
            />
          </label>

          {/* Preview Audio Before Saving */}
          {stagedPreviewUrl ? (
            <div className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] p-3 space-y-1.5">
              <p className="text-[11px] font-semibold text-[#C4A5FF]">Preview Before Saving:</p>
              <audio controls src={stagedPreviewUrl} className="w-full h-9" />
            </div>
          ) : null}

          <button
            type="submit"
            disabled={busy || !stagedFile}
            className="w-full inline-flex items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-[#7041A5] to-[#8B5CF6] text-white py-2.5 font-semibold disabled:opacity-45"
          >
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
            {busy ? 'Uploading Audio...' : existingMatchForTarget ? 'Upload & Replace Audio' : 'Upload & Assign Recording'}
          </button>
        </form>

        {/* Library Filter + Coverage Overview */}
        <div className="lg:col-span-7 lc-card p-5 space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative flex-1 min-w-[160px]">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[var(--lc-text-muted)]" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search prayer title, file, or speaker..."
                className="w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] pl-8 pr-3 py-2"
              />
            </div>
            <select
              aria-label="Filter audio assignment status"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as 'all' | 'has_audio' | 'missing_audio')}
              className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-2.5 py-2 font-semibold"
            >
              <option value="all">All ({prayers.length})</option>
              <option value="has_audio">Has Recording ({prayersWithAudioCount})</option>
              <option value="missing_audio">Missing Audio ({Math.max(0, prayers.length - prayersWithAudioCount)})</option>
            </select>
            <select
              aria-label="Filter prayer language"
              value={langFilter}
              onChange={(e) => setLangFilter(e.target.value)}
              className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-2.5 py-2"
            >
              {languages.map((l) => (
                <option key={l} value={l}>
                  {l === 'All' ? 'All Languages' : l}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-2.5 max-h-[600px] overflow-y-auto pr-1">
            {filteredPrayers.map((p) => {
              const tracks = recordingMapByPrayer.get(p.id) || recordingMapByPrayer.get(p.slug) || []
              return (
                <div key={p.id} className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] p-3.5 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="font-bold text-sm truncate">{p.title}</p>
                      <p className="text-[11px] text-[var(--lc-text-muted)]">
                        {p.language} • {tracks.length} recording{tracks.length === 1 ? '' : 's'}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      {tracks.length > 0 ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 text-emerald-300 px-2.5 py-0.5 text-[10px] font-bold">
                          <CheckCircle2 className="h-3 w-3" /> Assigned
                        </span>
                      ) : (
                        <span className="rounded-full bg-zinc-700/70 text-zinc-300 px-2.5 py-0.5 text-[10px] font-semibold">
                          Audio coming soon
                        </span>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedPrayerKey(p.id)
                          setLanguage(p.language || 'English')
                          setRecordingTitle(p.title)
                        }}
                        className="rounded-lg border border-[var(--lc-border)] hover:border-[#8B5CF6] px-2.5 py-1 font-semibold"
                      >
                        Select
                      </button>
                    </div>
                  </div>

                  {tracks.map((tr) => (
                    <div key={tr.id} className="rounded-lg border border-[var(--lc-border)] bg-[var(--lc-surface)] p-2.5 space-y-1.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="min-w-0">
                          <p className="font-semibold truncate">
                            {tr.language} — {tr.file_name}
                          </p>
                          <p className="text-[10px] text-[var(--lc-text-muted)]">
                            {formatBytes(tr.file_size_bytes)} • {formatSec(tr.duration_seconds)}
                            {tr.speaker_label ? ` • Narrator: ${tr.speaker_label}` : ''}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => setConfirmRemove(tr)}
                          className="inline-flex items-center gap-1 rounded-lg border border-red-500/40 bg-red-500/10 text-red-300 px-2.5 py-1 font-semibold"
                        >
                          <Trash2 className="h-3 w-3" /> Remove
                        </button>
                      </div>
                      <audio controls preload="none" src={tr.audio_url} className="w-full h-8" />
                    </div>
                  ))}
                </div>
              )
            })}
          </div>
        </div>
      </div>

      {/* Confirmation Modal */}
      {confirmRemove ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Confirm delete audio recording"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
        >
          <div className="lc-card max-w-md w-full p-5 space-y-3">
            <h3 className="font-bold text-sm text-red-300">Remove Prayer Audio Recording?</h3>
            <p className="text-xs text-[var(--lc-text-muted)] leading-relaxed">
              This will permanently remove <strong>{confirmRemove.file_name}</strong> ({confirmRemove.language}) from Supabase Storage and revert the prayer back to &ldquo;Audio coming soon.&rdquo; until a new recording is uploaded.
            </p>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setConfirmRemove(null)}
                className="rounded-xl border border-[var(--lc-border)] px-4 py-2 font-semibold"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleConfirmedDelete()}
                className="rounded-xl bg-red-600 hover:bg-red-500 text-white px-4 py-2 font-semibold"
              >
                {busy ? 'Removing...' : 'Remove Recording'}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  )
}
