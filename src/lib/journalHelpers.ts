import { BIBLE_BOOKS } from './bible.ts'

export interface JournalAttachment {
  id: string
  name: string
  mimeType: string
  kind: 'image' | 'drive_video' | 'link' | 'audio'
  url: string
  sizeBytes?: number
  addedAt: string
}

export interface LinkedBiblePassage {
  book: string
  chapter: number
  verseStart?: number
  verseEnd?: number
  label: string
}

export interface JournalEntryRecord {
  id: string
  title: string
  body: string
  contentHtml: string
  entryType: 'reflection' | 'prayer' | 'sermon_note' | 'study'
  notebookName: string
  folderName: string
  scriptureRef: string
  linkedPassages: LinkedBiblePassage[]
  drawingDataUrl: string
  attachments: JournalAttachment[]
  tags: string[]
  isFavourite: boolean
  isPrivate: boolean
  createdAt: string
  updatedAt?: string
  remoteUpdatedAt?: string | null
}

export const DEFAULT_NOTEBOOKS = [
  'Personal Devotions',
  'Sunday Sermons',
  'Prayer & Fasting',
  'Bible Study',
]

export const DEFAULT_FOLDERS = ['General', 'Verse Studies', 'Sermon Outlines', 'Prayers', 'Handwritten Notes']

const ALLOWED_TAGS = new Set(['B', 'STRONG', 'I', 'EM', 'U', 'H2', 'H3', 'P', 'BR', 'BLOCKQUOTE', 'UL', 'OL', 'LI', 'MARK', 'SPAN', 'DIV'])

/**
 * Minimal allowlist HTML sanitizer for rich journal notes.
 * Strips script/iframe/style tags, inline event handlers, and dangerous URLs cleanly
 * without extra external dependencies, working both in browser DOM and Node tests.
 */
export function sanitizeJournalHtml(rawHtml: string): string {
  if (!rawHtml || typeof rawHtml !== 'string') return ''

  // Strip dangerous container elements completely first
  let clean = rawHtml
    .replace(/<(script|style|iframe|object|embed|svg|math|form)[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<(script|style|iframe|object|embed|svg|math|form|input|meta|link)\b[^>]*\/?>/gi, '')
    .replace(/\son[a-z]+\s*=\s*(['"])[\s\S]*?\1/gi, '')
    .replace(/\son[a-z]+\s*=\s*[^\s>]+/gi, '')
    .replace(/javascript\s*:/gi, '')

  // Normalize arbitrary tags to safe allowlist while preserving inner text
  clean = clean.replace(/<\/?([a-zA-Z0-9-]+)([^>]*)>/g, (_full, tagName: string, attrs: string) => {
    const upper = tagName.toUpperCase()
    const isClosing = _full.startsWith('</')
    if (!ALLOWED_TAGS.has(upper)) return ''
    if (isClosing) return `</${tagName.toLowerCase()}>`
    if (upper === 'BR') return '<br>'
    if (upper === 'MARK') return '<mark class="bg-[#8B5CF6]/30 text-white px-1 rounded">'
    if (upper === 'BLOCKQUOTE') return '<blockquote class="border-l-2 border-[#8B5CF6] pl-3 italic text-zinc-300">'
    if (upper === 'UL') return '<ul class="list-disc pl-5 space-y-1">'
    if (upper === 'OL') return '<ol class="list-decimal pl-5 space-y-1">'
    if (upper === 'H2' || upper === 'H3') return `<${tagName.toLowerCase()} class="font-bold text-base mt-2">`
    // Strip untrusted attributes cleanly
    void attrs
    return `<${tagName.toLowerCase()}>`
  })

  return clean.trim()
}

export function stripHtmlToText(htmlOrText: string): string {
  if (!htmlOrText) return ''
  return htmlOrText
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|blockquote|h2|h3)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

export function parseJournalBodyWithRef(rawBody: string): { scriptureRef: string; body: string } {
  const match = (rawBody || '').match(/^\[([^\]]{1,120})\]\r?\n\r?\n([\s\S]*)$/)
  if (match) {
    return { scriptureRef: match[1].trim(), body: match[2] }
  }
  return { scriptureRef: '', body: rawBody || '' }
}

export function normalizeJournalEntry(raw: Partial<JournalEntryRecord> & Record<string, unknown>): JournalEntryRecord {
  const parsedBody = parseJournalBodyWithRef(typeof raw.body === 'string' ? raw.body : '')
  const plainBody = typeof raw.body === 'string' && !raw.body.startsWith('[') ? raw.body : parsedBody.body
  const safeHtml =
    typeof raw.contentHtml === 'string' && raw.contentHtml.trim()
      ? sanitizeJournalHtml(raw.contentHtml)
      : ''

  return {
    id: typeof raw.id === 'string' && raw.id ? raw.id : crypto.randomUUID(),
    title: typeof raw.title === 'string' ? raw.title : 'Untitled Note',
    body: plainBody || stripHtmlToText(safeHtml),
    contentHtml: safeHtml,
    entryType:
      raw.entryType === 'prayer' ||
      raw.entryType === 'sermon_note' ||
      raw.entryType === 'study'
        ? raw.entryType
        : 'reflection',
    notebookName:
      typeof raw.notebookName === 'string' && raw.notebookName.trim()
        ? raw.notebookName.trim()
        : 'Personal Devotions',
    folderName:
      typeof raw.folderName === 'string' && raw.folderName.trim()
        ? raw.folderName.trim()
        : 'General',
    scriptureRef:
      typeof raw.scriptureRef === 'string' && raw.scriptureRef.trim()
        ? raw.scriptureRef.trim()
        : parsedBody.scriptureRef,
    linkedPassages: Array.isArray(raw.linkedPassages)
      ? (raw.linkedPassages as LinkedBiblePassage[]).filter((p) => p && typeof p.label === 'string')
      : [],
    drawingDataUrl:
      typeof raw.drawingDataUrl === 'string' && raw.drawingDataUrl.startsWith('data:image/png;base64,')
        ? raw.drawingDataUrl
        : '',
    attachments: Array.isArray(raw.attachments)
      ? (raw.attachments as JournalAttachment[]).filter((a) => a && typeof a.url === 'string')
      : [],
    tags: Array.isArray(raw.tags) ? raw.tags.map((t) => String(t).trim()).filter(Boolean) : [],
    isFavourite: Boolean(raw.isFavourite),
    // Strictly private by default unless explicitly unchecked
    isPrivate: raw.isPrivate !== false,
    createdAt: typeof raw.createdAt === 'string' ? raw.createdAt : new Date().toISOString(),
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : undefined,
    remoteUpdatedAt: typeof raw.remoteUpdatedAt === 'string' ? raw.remoteUpdatedAt : null,
  }
}

export function extractNotebooksAndFolders(entries: JournalEntryRecord[]): {
  notebooks: string[]
  folders: string[]
} {
  const nbSet = new Set<string>(DEFAULT_NOTEBOOKS)
  const fSet = new Set<string>(DEFAULT_FOLDERS)
  for (const e of entries) {
    if (e.notebookName) nbSet.add(e.notebookName)
    if (e.folderName) fSet.add(e.folderName)
  }
  return {
    notebooks: Array.from(nbSet),
    folders: Array.from(fSet),
  }
}

export function getBookChaptersCount(bookNameOrId: string | number): number {
  if (typeof bookNameOrId === 'number' && Number.isInteger(bookNameOrId)) {
    return BIBLE_BOOKS.find((b) => b.id === bookNameOrId)?.chaptersCount ?? 1
  }
  const clean = String(bookNameOrId || '').trim().toLowerCase()
  const matched = BIBLE_BOOKS.find((b) => b.name.toLowerCase() === clean)
  return matched?.chaptersCount ?? 1
}

export function clampJournalChapter(bookNameOrId: string | number, chapter: number): number {
  const maxChapters = Math.max(1, getBookChaptersCount(bookNameOrId))
  const parsed = Math.trunc(Number(chapter))
  if (!Number.isFinite(parsed) || parsed < 1) return 1
  return Math.min(maxChapters, parsed)
}
