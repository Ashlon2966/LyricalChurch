export type ToastTone = 'success' | 'error' | 'warning' | 'info'

export interface ToastEntry {
  id: string
  type: ToastTone
  message: string
  dedupeKey: string
  createdAt: number
  durationMs: number
}

export function getDefaultToastDuration(type: ToastTone): number {
  return type === 'error' || type === 'warning' ? 6500 : 3500
}

export function shouldDedupeToast(
  existing: ToastEntry[],
  type: ToastTone,
  message: string,
  dedupeKey: string | undefined,
  nowMs: number,
  windowMs = 2000
): boolean {
  const key = dedupeKey || `${type}:${message}`
  return existing.some(
    (item) => item.dedupeKey === key && nowMs - item.createdAt <= windowMs
  )
}

export function appendToastList(
  existing: ToastEntry[],
  input: {
    id?: string
    type: ToastTone
    message: string
    dedupeKey?: string
    durationMs?: number
    nowMs?: number
  },
  maxItems = 4
): ToastEntry[] {
  const now = input.nowMs ?? Date.now()
  const message = input.message.trim()
  if (!message) return existing
  const dedupeKey = input.dedupeKey || `${input.type}:${message}`
  if (shouldDedupeToast(existing, input.type, message, dedupeKey, now)) {
    return existing
  }
  const entry: ToastEntry = {
    id: input.id ?? crypto.randomUUID(),
    type: input.type,
    message,
    dedupeKey,
    createdAt: now,
    durationMs: input.durationMs ?? getDefaultToastDuration(input.type),
  }
  return [...existing.slice(-(maxItems - 1)), entry]
}

export function isQuotaExceededError(errOrMsg: unknown): boolean {
  const text =
    typeof errOrMsg === 'string'
      ? errOrMsg
      : errOrMsg instanceof Error
        ? `${errOrMsg.name} ${errOrMsg.message}`
        : String(errOrMsg ?? '')
  return /quota|storage full|ns_error_dom_quota|exceeded the quota/i.test(text)
}

export function formatSaveOutcomeMessage(outcome: {
  savedLocally: boolean
  syncedToCloud?: boolean
  queued?: boolean
  conflict?: boolean
  localError?: string | null
  cloudError?: string | null
  itemLabel?: string
}): { tone: ToastTone; text: string } {
  const prefix = outcome.itemLabel ? `${outcome.itemLabel}: ` : ''

  if (!outcome.savedLocally) {
    if (outcome.localError && isQuotaExceededError(outcome.localError)) {
      return {
        tone: 'error',
        text: `${prefix}Storage quota exceeded. Unable to save locally on this device.`,
      }
    }
    return {
      tone: 'error',
      text: outcome.localError || `${prefix}Unable to save changes locally.`,
    }
  }

  if (outcome.conflict) {
    return {
      tone: 'warning',
      text: `${prefix}Saved locally, but a sync conflict was detected. Open Sync Status to resolve.`,
    }
  }

  if (outcome.syncedToCloud) {
    return {
      tone: 'success',
      text: `${prefix}Saved locally and synced to cloud.`,
    }
  }

  if (outcome.cloudError) {
    return {
      tone: 'warning',
      text: `${prefix}Saved locally, but cloud synchronization failed: ${outcome.cloudError}`,
    }
  }

  if (outcome.queued) {
    return {
      tone: 'info',
      text: `${prefix}Saved locally and queued for cloud synchronization.`,
    }
  }

  return {
    tone: 'info',
    text: `${prefix}Saved locally on this device.`,
  }
}
