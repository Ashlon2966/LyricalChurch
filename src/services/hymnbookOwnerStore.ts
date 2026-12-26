import { getSupabaseErrorMessage, supabase } from '../lib/supabase.ts'

export interface OwnerLibraryDocument {
  id: string
  slug: string
  title: string
  language: string
  category: string
  description: string
  local_asset_path: string
  owner_user_id: string
  owner_handle: string
  file_name: string
  file_size_bytes: number
  storage_bucket: string
  storage_path: string
  is_published: boolean
  allow_authenticated_read: boolean
  licensing_note: string
  created_at: string
  updated_at: string
}

export const LOCAL_KONKANI_HYMNBOOK_ASSETS: Array<
  Pick<
    OwnerLibraryDocument,
    'slug' | 'title' | 'language' | 'description' | 'local_asset_path' | 'owner_handle' | 'file_name' | 'file_size_bytes' | 'licensing_note'
  >
> = [
  {
    slug: 'konkani-hymns-with-translation-1',
    title: 'Konkani Hymns with Translation (Vol. 1)',
    language: 'Konkani / English',
    description: 'Curated Konkani worship hymns paired with English translation.',
    local_asset_path: 'holy_books/Hymns_with_translation.pdf',
    owner_handle: 'ashlon-braganca',
    file_name: 'Hymns_with_translation.pdf',
    file_size_bytes: 893909,
    licensing_note:
      'Local untracked PDF in holy_books/. Ownership is assigned strictly to @ashlon-braganca via Migration 026.',
  },
  {
    slug: 'konkani-hymns-with-translation-2',
    title: 'Konkani Hymns with Translation (Vol. 2)',
    language: 'Konkani / English',
    description: 'Second volume of Konkani worship hymns paired with English translation.',
    local_asset_path: 'holy_books/hymns_with_translation2.pdf',
    owner_handle: 'ashlon-braganca',
    file_name: 'hymns_with_translation2.pdf',
    file_size_bytes: 1050015,
    licensing_note:
      'Local untracked PDF in holy_books/. Ownership is assigned strictly to @ashlon-braganca via Migration 026.',
  },
]

export async function fetchOwnerLibraryDocuments(): Promise<{
  docs: OwnerLibraryDocument[]
  migration026Applied: boolean
}> {
  if (!supabase || (typeof navigator !== 'undefined' && !navigator.onLine)) {
    return { docs: [], migration026Applied: false }
  }
  const { data, error } = await supabase
    .from('platform_library_documents')
    .select('*')
    .order('slug', { ascending: true })

  if (error) {
    return { docs: [], migration026Applied: false }
  }
  return { docs: (data as OwnerLibraryDocument[]) ?? [], migration026Applied: true }
}

export async function ownerUploadAndPublishHymnbookPdf(params: {
  doc: OwnerLibraryDocument
  file?: File | null
  isPublished: boolean
  allowAuthenticatedRead: boolean
  description?: string
}): Promise<{ error: string | null }> {
  if (!supabase) return { error: 'Supabase is not configured.' }

  let storagePath = params.doc.storage_path
  let fileSize = params.doc.file_size_bytes

  if (params.file) {
    if (params.file.type && params.file.type !== 'application/pdf') {
      return { error: 'Only PDF documents are permitted in the Owner library.' }
    }
    storagePath = `hymnbooks/${params.doc.file_name}`
    fileSize = params.file.size
    const { error: uploadErr } = await supabase.storage
      .from('owner-documents')
      .upload(storagePath, params.file, {
        contentType: 'application/pdf',
        upsert: true,
      })
    if (uploadErr) return { error: getSupabaseErrorMessage(uploadErr) }
  }

  const { error } = await supabase
    .from('platform_library_documents')
    .update({
      storage_path: storagePath,
      file_size_bytes: fileSize,
      is_published: params.isPublished,
      allow_authenticated_read: params.allowAuthenticatedRead,
      ...(params.description !== undefined ? { description: params.description.trim() } : {}),
    })
    .eq('id', params.doc.id)

  return { error: error ? getSupabaseErrorMessage(error) : null }
}

export async function getOwnerDocumentSignedUrl(doc: OwnerLibraryDocument): Promise<string | null> {
  if (!supabase || !doc.storage_path) return null
  const { data, error } = await supabase.storage
    .from(doc.storage_bucket || 'owner-documents')
    .createSignedUrl(doc.storage_path, 3600)
  if (error || !data?.signedUrl) return null
  return data.signedUrl
}
