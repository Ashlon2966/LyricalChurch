import { useCallback, useEffect, useState } from 'react'
import { BookOpen, CheckCircle2, ExternalLink, FileText, Lock, Upload } from 'lucide-react'
import {
  LOCAL_KONKANI_HYMNBOOK_ASSETS,
  fetchOwnerLibraryDocuments,
  getOwnerDocumentSignedUrl,
  ownerUploadAndPublishHymnbookPdf,
  type OwnerLibraryDocument,
} from '../../services/hymnbookOwnerStore'

export function OwnerHymnbookLibraryPanel({
  isPlatformOwner,
  onToast,
}: {
  isPlatformOwner: boolean
  onToast: (msg: string) => void
}) {
  const [docs, setDocs] = useState<OwnerLibraryDocument[]>([])
  const [migration026Ready, setMigration026Ready] = useState(false)
  const [storageReadyMap, setStorageReadyMap] = useState<Record<string, boolean>>({})
  const [busyId, setBusyId] = useState<string | null>(null)

  const load = useCallback(async () => {
    const res = await fetchOwnerLibraryDocuments()
    setDocs(res.docs)
    setMigration026Ready(res.migration026Applied)
    if (res.docs.length > 0) {
      const checks = await Promise.all(
        res.docs.map(async (d) => [d.id, Boolean(await getOwnerDocumentSignedUrl(d))] as const)
      )
      setStorageReadyMap(Object.fromEntries(checks))
    } else {
      setStorageReadyMap({})
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  if (!isPlatformOwner) return null

  return (
    <div className="lc-card p-5 space-y-4 text-xs border-amber-400/35">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="font-bold text-sm flex items-center gap-2 text-amber-200">
            <BookOpen className="h-4 w-4" />
            Owner-Exclusive Konkani Hymnbook PDFs (@ashlon-braganca)
          </h3>
          <p className="text-[11px] text-[var(--lc-text-muted)] mt-0.5 leading-relaxed">
            Both PDFs in <code>holy_books/</code> remain preserved locally and are bound strictly to your Owner UUID in <code>platform_library_documents</code> and private bucket <code>owner-documents</code>, keeping ordinary users &amp; admins read-only when uploaded and published.
          </p>
        </div>
        <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 border border-amber-400/35 px-2.5 py-0.5 text-[10px] font-bold text-amber-200">
          <Lock className="h-3 w-3" /> Owner Only
        </span>
      </div>

      {!migration026Ready ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {LOCAL_KONKANI_HYMNBOOK_ASSETS.map((item) => (
            <div key={item.slug} className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] p-3.5 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <p className="font-bold flex items-center gap-1.5">
                  <FileText className="h-3.5 w-3.5 text-[#C4A5FF]" /> {item.title}
                </p>
                <span className="rounded bg-amber-500/15 text-amber-200 px-2 py-0.5 text-[10px] font-semibold">
                  Pending 026 SQL
                </span>
              </div>
              <p className="text-[11px] font-mono text-[var(--lc-text-muted)]">{item.local_asset_path}</p>
              <p className="text-[11px] text-[var(--lc-text-muted)]">
                Size: {(item.file_size_bytes / 1024).toFixed(1)} KB • Assigned Owner: <strong>@{item.owner_handle}</strong>
              </p>
            </div>
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {docs.map((doc) => {
            const hasStorageCopy = Boolean(storageReadyMap[doc.id])
            return (
            <div key={doc.id} className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] p-4 space-y-2.5">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="font-bold text-sm">{doc.title}</p>
                  <p className="text-[11px] font-mono text-[var(--lc-text-muted)]">{doc.local_asset_path}</p>
                </div>
                <div className="flex flex-col items-end gap-1 shrink-0">
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                      doc.is_published
                        ? 'bg-emerald-500/15 text-emerald-300'
                        : 'bg-zinc-700 text-zinc-300'
                    }`}
                  >
                    {doc.is_published ? 'Published' : 'Private Draft'}
                  </span>
                  <span
                    className={`rounded-full px-2 py-0.5 text-[9px] font-semibold ${
                      hasStorageCopy
                        ? 'bg-sky-500/15 text-sky-300'
                        : 'bg-amber-500/15 text-amber-200'
                    }`}
                  >
                    {hasStorageCopy ? 'Synced in Private Storage' : 'Local Only (Upload Required)'}
                  </span>
                </div>
              </div>

              <p className="text-[11px] text-[var(--lc-text-muted)]">
                Owner: <strong className="text-[#C4A5FF]">@{doc.owner_handle}</strong> • Size:{' '}
                {(doc.file_size_bytes / 1024).toFixed(1)} KB
              </p>

              <div className="flex flex-wrap items-center gap-2 pt-1">
                <label className="inline-flex items-center gap-1 rounded-lg border border-[var(--lc-border)] hover:border-[#8B5CF6] px-2.5 py-1.5 font-semibold cursor-pointer">
                  <Upload className="h-3 w-3" /> Sync Local PDF Copy
                  <input
                    type="file"
                    accept=".pdf,application/pdf"
                    className="sr-only"
                    onChange={async (e) => {
                      const file = e.target.files?.[0]
                      e.target.value = ''
                      if (!file) return
                      setBusyId(doc.id)
                      try {
                        const res = await ownerUploadAndPublishHymnbookPdf({
                          doc,
                          file,
                          isPublished: doc.is_published,
                          allowAuthenticatedRead: doc.allow_authenticated_read,
                        })
                        if (res.error) onToast(res.error)
                        else {
                          onToast(`Uploaded Storage copy of ${doc.file_name} under Owner control.`)
                          await load()
                        }
                      } finally {
                        setBusyId(null)
                      }
                    }}
                  />
                </label>

                <button
                  type="button"
                  disabled={busyId === doc.id || (!hasStorageCopy && !doc.is_published)}
                  title={!hasStorageCopy && !doc.is_published ? 'Sync/upload the PDF to Supabase Storage first' : undefined}
                  onClick={async () => {
                    if (!hasStorageCopy && !doc.is_published) {
                      onToast('Upload a Storage copy of the PDF before publishing read access.')
                      return
                    }
                    setBusyId(doc.id)
                    try {
                      const nextPub = !doc.is_published
                      const res = await ownerUploadAndPublishHymnbookPdf({
                        doc,
                        isPublished: nextPub,
                        allowAuthenticatedRead: nextPub,
                      })
                      if (res.error) onToast(res.error)
                      else {
                        onToast(nextPub ? 'Hymnbook enabled for signed-in readers.' : 'Hymnbook set to Owner-private.')
                        await load()
                      }
                    } finally {
                      setBusyId(null)
                    }
                  }}
                  className="inline-flex items-center gap-1 rounded-lg bg-[#7041A5]/30 border border-[#8B5CF6]/45 text-white px-2.5 py-1.5 font-semibold disabled:opacity-45"
                >
                  <CheckCircle2 className="h-3 w-3" />
                  {doc.is_published ? 'Make Private' : 'Publish Read Access'}
                </button>

                <button
                  type="button"
                  disabled={!hasStorageCopy}
                  onClick={async () => {
                    const url = await getOwnerDocumentSignedUrl(doc)
                    if (!url) onToast('Upload a Storage copy first to preview via signed URL.')
                    else window.open(url, '_blank', 'noopener,noreferrer')
                  }}
                  className="inline-flex items-center gap-1 rounded-lg border border-[var(--lc-border)] px-2.5 py-1.5 font-semibold disabled:opacity-45"
                >
                  <ExternalLink className="h-3 w-3" /> Preview
                </button>
              </div>
            </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
